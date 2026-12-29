/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { findByPropsLazy, findStoreLazy } from "@webpack";

interface MediaEngineLike {
    setInputVolume?: (volume: number) => void;
    getInputVolume?: () => number;
    setGain?: (gain: number) => void;
}

interface MediaEngineStoreLike {
    getInputVolume?: () => number;
    getMediaEngine?: () => MediaEngineLike | undefined;
    isAutomaticGainControl?: () => boolean;
}

interface MediaEngineActionsLike {
    setInputVolume?: (volume: number) => void;
    setAutomaticGainControl?: (enabled: boolean) => void;
}

const MediaEngineStore = findStoreLazy("MediaEngineStore") as MediaEngineStoreLike;
const MediaEngineActions = findByPropsLazy("setInputVolume", "setOutputVolume") as MediaEngineActionsLike;

export interface BoostConfig {
    enabled: boolean;
    percent: number; // 100 - 800
    enableLimiter: boolean;
    enableHighPass: boolean;
}

interface ActiveAudioChain {
    ctx: AudioContext;
    source: MediaStreamAudioSourceNode;
    highPass: BiquadFilterNode;
    gain: GainNode;
    limiter: DynamicsCompressorNode;
    destination: MediaStreamAudioDestinationNode;
    originalTrack: MediaStreamTrack;
}

const activeChains = new Set<ActiveAudioChain>();
let originalGetUserMedia: typeof navigator.mediaDevices.getUserMedia | null = null;
let savedOriginalInputVolume: number | null = null;
let isApplyingInternal = false;

let currentConfig: BoostConfig = {
    enabled: true,
    percent: 200,
    enableLimiter: true,
    enableHighPass: true
};

const MAX_BOOST_DB = 35;
const MAX_BOOST_PERCENT = Math.round(Math.pow(10, MAX_BOOST_DB / 20) * 100); // ~5623% (+35 dB)

export function dbToPercent(db: number): number {
    const safeDb = Math.min(MAX_BOOST_DB, Math.max(0, db));
    return Math.round(Math.pow(10, safeDb / 20) * 100);
}

export function percentToDb(percent: number): string {
    const gain = Math.max(0.01, percent / 100);
    const db = 20 * Math.log10(gain);
    return `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`;
}

function clampPercent(value: number): number {
    if (!Number.isFinite(value)) return 100;
    return Math.min(MAX_BOOST_PERCENT, Math.max(100, Math.round(value)));
}

function applyChainParams(chain: ActiveAudioChain, cfg: BoostConfig): void {
    const now = chain.ctx.currentTime;
    const targetGain = cfg.enabled ? clampPercent(cfg.percent) / 100 : 1;
    chain.gain.gain.setTargetAtTime(targetGain, now, 0.015);

    // High-pass filter cuts desk thumps and low hum before boosting
    chain.highPass.frequency.setTargetAtTime(cfg.enableHighPass && cfg.enabled ? 75 : 10, now, 0.02);

    // Transparent peak limiter prevents digital clipping / distortion at 200%-800%
    if (cfg.enableLimiter && cfg.enabled) {
        chain.limiter.threshold.setTargetAtTime(-1.5, now, 0.01);
        chain.limiter.knee.setTargetAtTime(6, now, 0.01);
        chain.limiter.ratio.setTargetAtTime(12, now, 0.01);
        chain.limiter.attack.setTargetAtTime(0.002, now, 0.01);
        chain.limiter.release.setTargetAtTime(0.12, now, 0.01);
    } else {
        chain.limiter.threshold.setTargetAtTime(0, now, 0.01);
        chain.limiter.ratio.setTargetAtTime(1, now, 0.01);
    }
}

function isScreenCaptureConstraint(constraints?: MediaStreamConstraints): boolean {
    if (!constraints || typeof constraints.audio !== "object" || constraints.audio === null) {
        return false;
    }
    const audioObj = constraints.audio as Record<string, unknown>;
    if ("chromeMediaSource" in audioObj) return true;
    const mandatory = audioObj.mandatory;
    if (mandatory && typeof mandatory === "object" && "chromeMediaSource" in (mandatory as Record<string, unknown>)) {
        return true;
    }
    return false;
}

function wrapMicrophoneStream(stream: MediaStream): MediaStream {
    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack) return stream;

    try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext; }).webkitAudioContext;
        if (!AudioCtx) return stream;

        const ctx = new AudioCtx({ latencyHint: "interactive" });
        const source = ctx.createMediaStreamSource(new MediaStream([audioTrack]));
        const highPass = ctx.createBiquadFilter();
        highPass.type = "highpass";
        highPass.Q.value = 0.707;

        const gain = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        const destination = ctx.createMediaStreamDestination();

        source.connect(highPass);
        highPass.connect(gain);
        gain.connect(limiter);
        limiter.connect(destination);

        const chain: ActiveAudioChain = {
            ctx,
            source,
            highPass,
            gain,
            limiter,
            destination,
            originalTrack: audioTrack
        };

        applyChainParams(chain, currentConfig);
        activeChains.add(chain);

        const cleanup = () => {
            activeChains.delete(chain);
            try {
                source.disconnect();
                highPass.disconnect();
                gain.disconnect();
                limiter.disconnect();
                void ctx.close();
            } catch {
                // Ignore cleanup errors
            }
        };

        audioTrack.addEventListener("ended", cleanup, { once: true });

        const processedTrack = destination.stream.getAudioTracks()[0];
        if (!processedTrack) {
            cleanup();
            return stream;
        }

        // Keep original track stop() behavior synchronized
        const origStop = processedTrack.stop.bind(processedTrack);
        processedTrack.stop = () => {
            origStop();
            try {
                audioTrack.stop();
            } catch {
                // Ignore errors
            }
            cleanup();
        };

        const outStream = new MediaStream();
        for (const vTrack of stream.getVideoTracks()) {
            outStream.addTrack(vTrack);
        }
        outStream.addTrack(processedTrack);
        return outStream;
    } catch {
        return stream;
    }
}

export function installGetUserMediaHook(): void {
    if (originalGetUserMedia || !navigator.mediaDevices?.getUserMedia) return;
    const nativeFn = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    originalGetUserMedia = navigator.mediaDevices.getUserMedia;

    navigator.mediaDevices.getUserMedia = async (constraints?: MediaStreamConstraints): Promise<MediaStream> => {
        const stream = await nativeFn(constraints);
        if (!currentConfig.enabled || !constraints?.audio || isScreenCaptureConstraint(constraints)) {
            return stream;
        }
        return wrapMicrophoneStream(stream);
    };
}

export function uninstallGetUserMediaHook(): void {
    if (originalGetUserMedia && navigator.mediaDevices) {
        navigator.mediaDevices.getUserMedia = originalGetUserMedia;
        originalGetUserMedia = null;
    }

    for (const chain of Array.from(activeChains)) {
        activeChains.delete(chain);
        try {
            chain.source.disconnect();
            chain.highPass.disconnect();
            chain.gain.disconnect();
            chain.limiter.disconnect();
            void chain.ctx.close();
        } catch {
            // Ignore cleanup errors
        }
    }
}

export function captureOriginalInputVolume(): void {
    if (savedOriginalInputVolume !== null) return;
    try {
        const current = MediaEngineStore?.getInputVolume?.();
        if (typeof current === "number" && Number.isFinite(current)) {
            savedOriginalInputVolume = Math.min(100, Math.max(0, current));
        }
    } catch {
        // Store might not be ready yet
    }
}

export function applyNativeInputVolume(percent: number): void {
    const target = clampPercent(percent);
    isApplyingInternal = true;
    try {
        // 1. Apply directly to Discord's native voice engine (discord_voice)
        const engine = MediaEngineStore?.getMediaEngine?.();
        engine?.setInputVolume?.(target);

        // 2. Also notify MediaEngineActions so Discord state stays in sync
        MediaEngineActions?.setInputVolume?.(target);
    } catch {
        // Ignore if voice engine is not initialized yet
    } finally {
        window.setTimeout(() => {
            isApplyingInternal = false;
        }, 50);
    }
}

export function restoreOriginalInputVolume(): void {
    const restoreTo = savedOriginalInputVolume ?? 100;
    savedOriginalInputVolume = null;
    isApplyingInternal = true;
    try {
        const engine = MediaEngineStore?.getMediaEngine?.();
        engine?.setInputVolume?.(restoreTo);
        MediaEngineActions?.setInputVolume?.(restoreTo);
    } catch {
        // Ignore errors during teardown
    } finally {
        isApplyingInternal = false;
    }
}

export function isInternalVolumeChange(): boolean {
    return isApplyingInternal;
}

export function getActiveConfig(): BoostConfig {
    return { ...currentConfig };
}

export function updateBoostConfig(partial: Partial<BoostConfig>, pushNative = true): void {
    currentConfig = {
        ...currentConfig,
        ...partial,
        percent: clampPercent(partial.percent ?? currentConfig.percent)
    };

    for (const chain of activeChains) {
        applyChainParams(chain, currentConfig);
    }

    if (pushNative && currentConfig.enabled) {
        applyNativeInputVolume(currentConfig.percent);
    }
}
