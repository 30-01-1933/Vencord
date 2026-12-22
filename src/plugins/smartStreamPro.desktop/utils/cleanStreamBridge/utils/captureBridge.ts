/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { findByCode, findByProps } from "@webpack";
import {
    ChannelStore,
    FluxDispatcher,
    MediaEngineStore,
    SelectedChannelStore,
    showToast
} from "@webpack/common";

const logger = new Logger("CleanStreamBridge:Capture");

function toast(text: string, variant: "success" | "critical" | "default" = "default"): void {
    showToast({ text, variant });
}

export function getOutgoingStreamVideoTrack(): MediaStreamTrack | null {
    try {
        const engine = MediaEngineStore?.getMediaEngine?.();
        if (!engine || typeof engine.eachConnection !== "function") return null;

        let track: MediaStreamTrack | null = null;
        engine.eachConnection((conn: any) => {
            if (track) return;
            if (conn.streamUserId && conn.streamUserId !== conn.userId) return;

            const t = conn.input?.getVideoStream?.()?.getVideoTracks?.()?.[0];
            if (t && t.readyState === "live") {
                track = t;
            }
        }, "stream");

        return track;
    } catch {
        return null;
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
