/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { MediaEngineStore } from "@webpack/common";

const BADGE_ID = "csb-freeze-badge";
const POLL_MS = 2000;

let pollTimer: number | null = null;
let prevFramesEncoded = 0;
let prevFramesDropped = 0;
let prevPacketsLost = 0;
let prevNackCount = 0;
let initializedSample = false;
let isCheckingHealth = false;
let mutatedContainer: HTMLElement | null = null;
let prevContainerPosition: string | null = null;

function findStreamTileContainer(): HTMLElement | null {
    // Bottom-left active stream panel / mini preview card in Discord's sidebar
    const candidates = document.querySelectorAll<HTMLElement>(
        '[class*="activityPanel"], [class*="panel_"] [class*="actions_"], [class*="streamPreview"]'
    );
    for (const el of candidates) {
        const text = el.textContent?.toLowerCase() ?? "";
        if (text.includes("1080p") || text.includes("720p") || text.includes("60fps") || text.includes("yayında") || el.querySelector('[aria-label*="Yayını"], [aria-label*="Stop Streaming"], [aria-label*="Stream"]')) {
            return el;
        }
    }

    // Fallback: locate the Stop Streaming / Screen Share control button's panel container
    const stopBtn = document.querySelector<HTMLElement>(
        'button[aria-label*="Yayını Durdur"], button[aria-label*="Stop Streaming"]'
    );
    return stopBtn?.closest('[class*="panel_"], [class*="container_"]') as HTMLElement | null;
}

function restoreContainerPosition(): void {
    if (mutatedContainer && prevContainerPosition !== null) {
        mutatedContainer.style.position = prevContainerPosition;
    }
    mutatedContainer = null;
    prevContainerPosition = null;
}

function setFreezeBadge(visible: boolean, reason?: string): void {
    const existing = document.getElementById(BADGE_ID);

    if (!visible) {
        existing?.remove();
        restoreContainerPosition();
        return;
    }

    const container = findStreamTileContainer();
    if (!container) return;

    if (existing) {
        if (reason) existing.title = reason;
        return;
    }

    if (getComputedStyle(container).position === "static") {
        mutatedContainer = container;
        prevContainerPosition = container.style.position;
        container.style.position = "relative";
    }

    const badge = document.createElement("span");
    badge.id = BADGE_ID;
    badge.className = "csb-freeze-badge";
    badge.textContent = "!";
    badge.title = reason ?? "Yayında donma veya kare düşüşü algılandı.";
    container.appendChild(badge);
}

async function checkStreamHealth(): Promise<void> {
    if (isCheckingHealth) return;
    isCheckingHealth = true;
    try {
        const engine = MediaEngineStore?.getMediaEngine?.();
        if (!engine || typeof engine.eachConnection !== "function") {
            setFreezeBadge(false);
            return;
        }

        let streamConn: any = null;
        engine.eachConnection((conn: any) => {
            if (!streamConn && (!conn.streamUserId || conn.streamUserId === conn.userId)) {
                streamConn = conn;
            }
        }, "stream");

        if (!streamConn || typeof streamConn.getStats !== "function") {
            setFreezeBadge(false);
            return;
        }

        const stats: any = await streamConn.getStats().catch(() => null);
        const videoOut = Array.isArray(stats?.rtp?.outbound)
            ? stats.rtp.outbound.find((s: any) => s.type === "video")
            : null;

        if (!videoOut) {
            setFreezeBadge(false);
            return;
        }

        const framesEncoded = Number(videoOut.framesEncoded ?? 0);
        const framesDropped = Number(videoOut.framesDropped ?? 0);
        const packetsLost = Number(videoOut.packetsLost ?? 0);
        const nackCount = Number(videoOut.nackCount ?? 0);
        const fpsSent = typeof videoOut.frameRateSent === "number" ? videoOut.frameRateSent : null;
        const bitrateSent = Number(videoOut.bitrateSent ?? 0);

        if (!initializedSample) {
            initializedSample = true;
            prevFramesEncoded = framesEncoded;
            prevFramesDropped = framesDropped;
            prevPacketsLost = packetsLost;
            prevNackCount = nackCount;
            setFreezeBadge(false);
            return;
        }

        const dEncoded = framesEncoded - prevFramesEncoded;
        const dDropped = framesDropped - prevFramesDropped;
        const dLost = packetsLost - prevPacketsLost;
        const dNack = nackCount - prevNackCount;

        prevFramesEncoded = framesEncoded;
        prevFramesDropped = framesDropped;
        prevPacketsLost = packetsLost;
        prevNackCount = nackCount;

        // If stream is paused (0 viewers, 0 bitrate), do not trigger false freeze warnings
        const hasViewers = bitrateSent > 0 || dEncoded > 0;
        if (!hasViewers) {
            setFreezeBadge(false);
            return;
        }

        const reasons: string[] = [];
        if (dDropped >= 5) reasons.push(`${dDropped} kare düştü`);
        if (fpsSent !== null && fpsSent > 0 && fpsSent < 20) reasons.push(`FPS düştü (${Math.round(fpsSent)})`);
        if (dLost >= 10) reasons.push(`${dLost} paket kaybı`);
        if (dNack >= 60) reasons.push(`Ağ tıkanıklığı (NACK: +${dNack})`);

        if (reasons.length > 0) {
            setFreezeBadge(true, `Yayında donma algılandı: ${reasons.join(" • ")}`);
        } else {
            setFreezeBadge(false);
        }
    } catch {
        setFreezeBadge(false);
    } finally {
        isCheckingHealth = false;
    }
}

export function startFreezeMonitor(): void {
    stopFreezeMonitor();
    pollTimer = window.setInterval(() => {
        void checkStreamHealth();
    }, POLL_MS);
}

export function stopFreezeMonitor(): void {
    if (pollTimer !== null) {
        window.clearInterval(pollTimer);
        pollTimer = null;
    }
    initializedSample = false;
    isCheckingHealth = false;
    prevFramesEncoded = 0;
    prevFramesDropped = 0;
    prevPacketsLost = 0;
    prevNackCount = 0;
    setFreezeBadge(false);
}
