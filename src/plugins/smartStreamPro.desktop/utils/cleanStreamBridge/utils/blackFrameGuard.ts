/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { getOutgoingStreamVideoTrack } from "./captureBridge";

type BlackFrameListener = (detected: boolean) => void;
const listeners = new Set<BlackFrameListener>();

let blackFrameDetected = false;
let consecutiveBlackCount = 0;
let watchdogTimer: number | null = null;
let sampleVideo: HTMLVideoElement | null = null;
let sampleCanvas: HTMLCanvasElement | null = null;
let sampleCtx: CanvasRenderingContext2D | null = null;
let boundTrackId: string | null = null;
let isTicking = false;

const SAMPLE_INTERVAL_MS = 1500;
const CONSECUTIVE_THRESHOLD = 3;
const LUMINANCE_THRESHOLD = 3;

function notifyBlackFrame(detected: boolean): void {
    if (blackFrameDetected === detected) return;
    blackFrameDetected = detected;
    for (const listener of listeners) {
        try {
            listener(detected);
        } catch {
            // Ignore listener errors
        }
    }
}

export function isBlackFrameDetected(): boolean {
    return blackFrameDetected;
}

export function subscribeBlackFrame(listener: BlackFrameListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function resetBlackFrameAlert(): void {
    consecutiveBlackCount = 0;
    notifyBlackFrame(false);
}

function ensureSamplingElements(): boolean {
    if (!sampleCanvas) {
        sampleCanvas = document.createElement("canvas");
        sampleCanvas.width = 16;
        sampleCanvas.height = 9;
        sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
    }
    if (!sampleVideo) {
        sampleVideo = document.createElement("video");
        sampleVideo.muted = true;
        sampleVideo.playsInline = true;
        sampleVideo.autoplay = true;
    }
    return Boolean(sampleCtx && sampleVideo);
}

function measureSampleLuminance(): number | null {
    if (!sampleVideo || !sampleCtx || sampleVideo.readyState < 2 || sampleVideo.videoWidth === 0) {
        return null;
    }

    sampleCtx.drawImage(sampleVideo, 0, 0, 16, 9);
    const { data } = sampleCtx.getImageData(0, 0, 16, 9);

    let totalLum = 0;
    const pixelCount = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
        totalLum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }

    return totalLum / pixelCount;
}

async function tickWatchdog(): Promise<void> {
    if (isTicking) return;
    isTicking = true;
    try {
        const track = getOutgoingStreamVideoTrack();
        if (!track) {
            consecutiveBlackCount = 0;
            return;
        }

        if (!ensureSamplingElements() || !sampleVideo) return;

        if (boundTrackId !== track.id) {
            boundTrackId = track.id;
            sampleVideo.srcObject = new MediaStream([track]);
            await sampleVideo.play().catch(() => { });
            if (watchdogTimer === null) return;
        }

        const avgLum = measureSampleLuminance();
        if (avgLum === null) return;

        if (avgLum < LUMINANCE_THRESHOLD) {
            consecutiveBlackCount += 1;
            if (consecutiveBlackCount >= CONSECUTIVE_THRESHOLD) {
                notifyBlackFrame(true);
            }
        } else {
            consecutiveBlackCount = 0;
            notifyBlackFrame(false);
        }
    } finally {
        isTicking = false;
    }
}

/**
 * Starts the 1.5s black-frame watchdog while a Go Live stream is active.
 */
export function startBlackFrameWatchdog(enabled: boolean): void {
    stopBlackFrameWatchdog();
    if (!enabled) return;

    watchdogTimer = window.setInterval(() => {
        void tickWatchdog();
    }, SAMPLE_INTERVAL_MS);
}

/**
 * Stops the watchdog and immediately releases all video, stream, and canvas resources.
 */
export function stopBlackFrameWatchdog(): void {
    if (watchdogTimer !== null) {
        window.clearInterval(watchdogTimer);
        watchdogTimer = null;
    }

    if (sampleVideo) {
        sampleVideo.pause();
        sampleVideo.srcObject = null;
        sampleVideo = null;
    }

    sampleCanvas = null;
    sampleCtx = null;
    boundTrackId = null;
    isTicking = false;
    consecutiveBlackCount = 0;
    notifyBlackFrame(false);
}
