/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { findByCode, findByProps } from "@webpack";
import {
    ApplicationStreamingStore,
    ChannelStore,
    FluxDispatcher,
    MediaEngineStore,
    SelectedChannelStore,
    showToast
} from "@webpack/common";

const logger = new Logger("CleanStreamBridge:Capture");

export interface VideoCaptureDeviceInfo {
    deviceId: string;
    label: string;
}

export type BridgeSourceMode = "standard" | "virtual";

type StateListener = (mode: BridgeSourceMode) => void;
const stateListeners = new Set<StateListener>();

let currentMode: BridgeSourceMode = "standard";
let originalVideoTrack: MediaStreamTrack | null = null;
let activeVirtualStream: MediaStream | null = null;
let activeVirtualSender: RTCRtpSender | null = null;

function notifyState(): void {
    for (const listener of stateListeners) {
        try {
            listener(currentMode);
        } catch {
            // Ignore listener errors
        }
    }
}

export function subscribeBridgeState(listener: StateListener): () => void {
    stateListeners.add(listener);
    return () => stateListeners.delete(listener);
}

export function getBridgeMode(): BridgeSourceMode {
    return currentMode;
}

export function getActiveVirtualVideoTrack(): MediaStreamTrack | null {
    return activeVirtualStream?.getVideoTracks()?.[0] ?? null;
}

function toast(text: string, variant: "success" | "critical" | "default" = "default"): void {
    showToast({ text, variant });
}

/**
 * Enumerates available videoinput devices (OBS Virtual Camera, HDMI Capture Cards, NDI, etc.).
 */
export async function enumerateVideoCaptureDevices(): Promise<VideoCaptureDeviceInfo[]> {
    if (!navigator.mediaDevices?.enumerateDevices) return [];

    try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter(d => d.kind === "videoinput");

        return videoInputs.map((d, idx) => ({
            deviceId: d.deviceId,
            label: d.label || `Video Yakalama Cihazı ${idx + 1}`
        }));
    } catch (err) {
        logger.error("Video cihazları listelenemedi:", err);
        return [];
    }
}

function findStreamConnectionAndSender(): { conn: any; sender: RTCRtpSender; } | null {
    const engine = MediaEngineStore?.getMediaEngine?.();
    if (!engine || typeof engine.eachConnection !== "function") return null;

    let result: { conn: any; sender: RTCRtpSender; } | null = null;

    engine.eachConnection((conn: any) => {
        if (result) return;
        if (conn.streamUserId && conn.streamUserId !== conn.userId) return;

        const pc: RTCPeerConnection | undefined = conn.pc ?? conn.peerConnection;
        if (!pc || typeof pc.getSenders !== "function") return;

        const videoSender = pc.getSenders().find(s => s.track?.kind === "video")
            ?? pc.getSenders().find(s => s.dtmf === null);

        if (videoSender) {
            result = { conn, sender: videoSender };
        }
    }, "stream");

    return result;
}

export function getOutgoingStreamVideoTrack(): MediaStreamTrack | null {
    const virtualTrack = getActiveVirtualVideoTrack();
    if (virtualTrack && virtualTrack.readyState === "live") {
        return virtualTrack;
    }

    const found = findStreamConnectionAndSender();
    if (found?.sender?.track && found.sender.track.readyState === "live") {
        return found.sender.track;
    }

    let fallbackTrack: MediaStreamTrack | null = null;
    const engine = MediaEngineStore?.getMediaEngine?.();
    engine?.eachConnection?.((conn: any) => {
        if (fallbackTrack) return;
        if (conn.streamUserId && conn.streamUserId !== conn.userId) return;
        const t = conn.input?.getVideoStream?.()?.getVideoTracks?.()?.[0];
        if (t && t.readyState === "live") fallbackTrack = t;
    }, "stream");

    return fallbackTrack;
}

async function applyBridgeEncodingParams(conn: any, sender: RTCRtpSender, bitrateMbps: number): Promise<void> {
    const clampedMbps = Math.min(50, Math.max(5, bitrateMbps || 20));
    const bitrateBps = Math.round(clampedMbps * 1_000_000);

    try {
        if (conn.videoQualityManager?.setGoliveQuality) {
            const existing = conn.videoQualityManager.goliveMaxQuality ?? {};
            conn.videoQualityManager.setGoliveQuality({
                ...existing,
                bitrateMin: Math.round(bitrateBps * 0.75),
                bitrateMax: bitrateBps,
                bitrateTarget: bitrateBps
            });
        }
    } catch {
        // Ignore if quality manager is unavailable
    }

    try {
        const params = sender.getParameters();
        if (params.encodings?.length) {
            params.degradationPreference = "maintain-framerate";
            for (const enc of params.encodings) {
                enc.maxBitrate = bitrateBps;
                enc.maxFramerate = 60;
                enc.networkPriority = "high";
            }
            await sender.setParameters(params);
        }
    } catch (err) {
        logger.debug("RTCRtpSender.setParameters atlandı:", err);
    }
}

/**
 * Captures the selected virtual camera / capture card at 1080p60 and replaces
 * the outgoing Go Live video track while keeping system/app audio intact.
 */
export async function switchToVirtualCapture(deviceId: string, bitrateMbps: number): Promise<boolean> {
    const activeStream = ApplicationStreamingStore?.getCurrentUserActiveStream?.();
    if (!activeStream) {
        toast("Önce bir Go Live ekran yayını başlatın.", "critical");
        return false;
    }

    const found = findStreamConnectionAndSender();
    if (!found) {
        toast("Aktif yayın WebRTC bağlantısı bulunamadı.", "critical");
        return false;
    }

    try {
        const constraints: MediaStreamConstraints = {
            video: {
                ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
                width: { ideal: 1920 },
                height: { ideal: 1080 },
                frameRate: { ideal: 60, max: 60 }
            },
            audio: false
        };

        const nextStream = await navigator.mediaDevices.getUserMedia(constraints);
        const nextTrack = nextStream.getVideoTracks()[0];
        if (!nextTrack) {
            nextStream.getTracks().forEach(t => t.stop());
            toast("Seçilen cihazdan video akışı alınamadı.", "critical");
            return false;
        }

        if (!originalVideoTrack && found.sender.track) {
            originalVideoTrack = found.sender.track;
        }

        // Stop any previously active virtual stream tracks
        if (activeVirtualStream) {
            activeVirtualStream.getTracks().forEach(t => t.stop());
        }

        await found.sender.replaceTrack(nextTrack);
        activeVirtualStream = nextStream;
        activeVirtualSender = found.sender;

        await applyBridgeEncodingParams(found.conn, found.sender, bitrateMbps);

        currentMode = "virtual";
        notifyState();
        toast("Sanal Capture Kartı yayına bağlandı.", "success");
        return true;
    } catch (err: any) {
        logger.error("Sanal capture cihazına geçilemedi:", err);
        toast(`Sanal capture başlatılamadı: ${err?.message ?? "Cihaz meşgul veya izin reddedildi."}`, "critical");
        return false;
    }
}

/**
 * Restores the original Go Live screen/window capture track and stops the virtual track.
 */
export async function restoreStandardCapture(): Promise<boolean> {
    try {
        const sender = activeVirtualSender ?? findStreamConnectionAndSender()?.sender ?? null;
        if (sender && originalVideoTrack && originalVideoTrack.readyState === "live") {
            await sender.replaceTrack(originalVideoTrack);
        }

        cleanupVirtualCapture();
        toast("Standart ekran yakalamaya dönüldü.", "default");
        return true;
    } catch (err: any) {
        logger.error("Standart yakalamaya dönülemedi:", err);
        cleanupVirtualCapture();
        toast("Standart yakalamaya dönülürken hata oluştu.", "critical");
        return false;
    }
}

export function cleanupVirtualCapture(): void {
    if (activeVirtualStream) {
        activeVirtualStream.getTracks().forEach(t => t.stop());
        activeVirtualStream = null;
    }
    activeVirtualSender = null;
    originalVideoTrack = null;

    if (currentMode !== "standard") {
        currentMode = "standard";
        notifyState();
    }
}

/**
 * Switches the active Go Live stream to full primary monitor capture without dropping voice.
 */
export async function switchToPrimaryMonitor(): Promise<boolean> {
    const voiceChannelId = SelectedChannelStore?.getVoiceChannelId?.();
    if (!voiceChannelId) {
        toast("Ses kanalına bağlı değilsiniz.", "critical");
        return false;
    }

    const desktopCapture = (globalThis as any).DiscordNative?.desktopCapture;
    if (!desktopCapture?.getDesktopCaptureSources) {
        toast("Masaüstü ekran yakalama modülü kullanılamıyor.", "critical");
        return false;
    }

    try {
        cleanupVirtualCapture();

        const sources: any[] = await desktopCapture.getDesktopCaptureSources({
            types: ["screen"],
            thumbnailSize: { width: 160, height: 90 }
        });

        const primary = sources[0];
        if (!primary) {
            toast("Birincil monitör bulunamadı.", "critical");
            return false;
        }

        const channel = ChannelStore?.getChannel?.(voiceChannelId);
        const guildId = channel?.guild_id ?? null;

        const mod = findByProps("startStream") ?? findByCode('type:"STREAM_START"');
        const startFn = typeof mod === "function"
            ? mod
            : (typeof mod?.startStream === "function" ? mod.startStream.bind(mod) : null);

        if (startFn) {
            startFn(guildId, voiceChannelId, {
                pid: null,
                sourceId: primary.id,
                sourceName: primary.name,
                previewDisabled: false,
                sound: true,
                analyticsLocations: []
            });
        } else {
            FluxDispatcher.dispatch({
                type: "STREAM_START",
                guildId,
                channelId: voiceChannelId,
                pid: null,
                sourceId: primary.id,
                sourceName: primary.name,
                sound: true,
                analyticsLocations: []
            });
        }

        toast(`Tam ekran monitöre geçildi: ${primary.name}`, "success");
        return true;
    } catch (err: any) {
        logger.error("Tam ekran monitöre geçilemedi:", err);
        toast(`Monitöre geçilemedi: ${err?.message ?? "Bilinmeyen hata"}`, "critical");
        return false;
    }
}
