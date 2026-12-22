/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import { PluginNative } from "@utils/types";
import { findByCode, findByProps } from "@webpack";
import {
    ApplicationStreamingStore,
    ChannelStore,
    FluxDispatcher,
    SelectedChannelStore,
    showToast
} from "@webpack/common";

const logger = new Logger("CleanStreamBridge:Hotkey");

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.CleanStreamBridge ?? null;
}

export interface MonitorSource {
    id: string;
    name: string;
    index: number;
    resolution: string;
    thumbnailDataUrl: string | null;
}

export interface HotkeyStreamConfig {
    shortcut: string;
    monitorId: string;
    includeSystemAudio: boolean;
}

const CSB_BIND_ID = 95821;
const CSB_BIND_ID_ALT = 95822;
let lastTriggerTime = 0;
let currentGetConfig: (() => HotkeyStreamConfig) | null = null;

const KEY_NAME_TO_VK: Record<string, number> = {
    CTRL: 0xA2,
    CONTROL: 0xA2,
    RCTRL: 0xA3,
    ALT: 0xA4,
    RALT: 0xA5,
    SHIFT: 0xA0,
    RSHIFT: 0xA1,
    META: 0x5B,
    SUPER: 0x5B,
    SPACE: 0x20,
    ENTER: 0x0D,
    RETURN: 0x0D,
    TAB: 0x09,
    ESCAPE: 0x1B,
    ESC: 0x1B,
    BACKSPACE: 0x08,
    DELETE: 0x2E,
    INSERT: 0x2D,
    HOME: 0x24,
    END: 0x23,
    PAGEUP: 0x21,
    PAGEDOWN: 0x22,
    UP: 0x26,
    DOWN: 0x28,
    LEFT: 0x25,
    RIGHT: 0x27,
    CAPSLOCK: 0x14,
    PRINTSCREEN: 0x2C,
    PAUSE: 0x13,
    "`": 0xC0,
    "-": 0xBD,
    "=": 0xBB,
    "[": 0xDB,
    "]": 0xDD,
    "\\": 0xDC,
    ";": 0xBA,
    "'": 0xDE,
    ",": 0xBC,
    ".": 0xBE,
    "/": 0xBF
};

for (let i = 1; i <= 24; i++) KEY_NAME_TO_VK[`F${i}`] = 0x70 + (i - 1);
for (let c = 65; c <= 90; c++) KEY_NAME_TO_VK[String.fromCharCode(c)] = c;
for (let d = 0; d <= 9; d++) KEY_NAME_TO_VK[String(d)] = 0x30 + d;

function parseShortcutToDiscordCombos(shortcut: string): [number, number][][] {
    const parts = shortcut.split("+").map(p => p.trim().toUpperCase()).filter(Boolean);
    if (!parts.length) return [];

    const primary: [number, number][] = [];
    const rightMod: [number, number][] = [];
    let hasMod = false;

    for (const part of parts) {
        const vk = KEY_NAME_TO_VK[part];
        if (!vk) return [];
        primary.push([0, vk]);
        if (part === "CTRL" || part === "CONTROL") {
            rightMod.push([0, 0xA3]);
            hasMod = true;
        } else if (part === "ALT") {
            rightMod.push([0, 0xA5]);
            hasMod = true;
        } else if (part === "SHIFT") {
            rightMod.push([0, 0xA1]);
            hasMod = true;
        } else {
            rightMod.push([0, vk]);
        }
    }

    return hasMod ? [primary, rightMod] : [primary];
}

function toElectronAccelerator(shortcut: string): string {
    return shortcut
        .split("+")
        .map(p => p.trim())
        .filter(Boolean)
        .map(p => (p.toUpperCase() === "CTRL" ? "CommandOrControl" : p))
        .join("+");
}

function notifyToast(text: string, variant: "success" | "critical" | "default" = "default"): void {
    showToast({ text, variant });
}

export async function getAvailableMonitors(): Promise<MonitorSource[]> {
    const desktopCapture = (globalThis as any).DiscordNative?.desktopCapture;
    if (!desktopCapture?.getDesktopCaptureSources) return [];

    try {
        const sources: any[] = await desktopCapture.getDesktopCaptureSources({
            types: ["screen"],
            thumbnailSize: { width: 320, height: 180 }
        });
        const fallbackRes = `${window.screen?.width ?? 1920}x${window.screen?.height ?? 1080}`;

        return sources.map((src, idx) => {
            const thumbUrl = typeof src.thumbnail?.toDataURL === "function"
                ? src.thumbnail.toDataURL()
                : (typeof src.thumbnail === "string" ? src.thumbnail : null);
            const resMatch = typeof src.name === "string" ? src.name.match(/(\d{3,4})\s*[x×]\s*(\d{3,4})/i) : null;
            return {
                id: src.id,
                name: src.name || `Ekran ${idx + 1}`,
                index: idx + 1,
                resolution: resMatch ? `${resMatch[1]}x${resMatch[2]}` : (idx === 0 ? fallbackRes : "Tam Ekran"),
                thumbnailDataUrl: thumbUrl
            };
        });
    } catch (err) {
        logger.error("Monitörler listelenemedi:", err);
        return [];
    }
}

export async function toggleQuickFullscreenStream(config: HotkeyStreamConfig): Promise<void> {
    const now = Date.now();
    if (now - lastTriggerTime < 350) return;
    lastTriggerTime = now;

    const activeStream = ApplicationStreamingStore?.getCurrentUserActiveStream?.();
    if (activeStream) {
        const streamKey = (activeStream as any).streamKey
            ?? `${activeStream.streamType}:${activeStream.guildId ? `${activeStream.guildId}:` : ""}${activeStream.channelId}:${activeStream.ownerId}`;
        try {
            const mod = findByProps("stopStream") ?? findByCode('type:"STREAM_STOP"');
            const stopFn = typeof mod === "function"
                ? mod
                : (typeof mod?.stopStream === "function" ? mod.stopStream.bind(mod) : null);

            if (stopFn) {
                stopFn(streamKey);
            } else {
                FluxDispatcher.dispatch({ type: "STREAM_STOP", streamKey });
            }
            notifyToast("Tam ekran yayını durduruldu.", "default");
        } catch (err: any) {
            logger.error("Yayın durdurulamadı:", err);
            notifyToast(`Yayın durdurulamadı: ${err?.message ?? "Bilinmeyen hata"}`, "critical");
        }
        return;
    }

    const voiceChannelId = SelectedChannelStore?.getVoiceChannelId?.();
    if (!voiceChannelId) {
        notifyToast("Yayın başlatmak için önce bir ses kanalına katılın.", "critical");
        return;
    }

    const monitors = await getAvailableMonitors();
    if (!monitors.length) {
        notifyToast("Yakalanabilir monitör bulunamadı.", "critical");
        return;
    }

    const selectedMonitor = monitors.find(m => m.id === config.monitorId) ?? monitors[0];
    const channel = ChannelStore?.getChannel?.(voiceChannelId);
    const guildId = channel?.guild_id ?? null;

    try {
        const mod = findByProps("startStream") ?? findByCode('type:"STREAM_START"');
        const startFn = typeof mod === "function"
            ? mod
            : (typeof mod?.startStream === "function" ? mod.startStream.bind(mod) : null);

        if (startFn) {
            startFn(guildId, voiceChannelId, {
                pid: null,
                sourceId: selectedMonitor.id,
                sourceName: selectedMonitor.name,
                previewDisabled: false,
                sound: config.includeSystemAudio,
                analyticsLocations: []
            });
        } else {
            FluxDispatcher.dispatch({
                type: "STREAM_START",
                guildId,
                channelId: voiceChannelId,
                pid: null,
                sourceId: selectedMonitor.id,
                sourceName: selectedMonitor.name,
                sound: config.includeSystemAudio,
                analyticsLocations: []
            });
        }
        notifyToast(`Tam ekran yayını başlatıldı: ${selectedMonitor.name}`, "success");
    } catch (err: any) {
        logger.error("Yayın başlatılamadı:", err);
        notifyToast(`Yayın başlatılamadı: ${err?.message ?? "Bilinmeyen hata"}`, "critical");
    }
}

export async function registerCsbGlobalHotkey(shortcut: string, getConfig: () => HotkeyStreamConfig): Promise<void> {
    await unregisterCsbGlobalHotkey();
    if (!shortcut) return;

    currentGetConfig = getConfig;
    const trigger = () => {
        if (currentGetConfig) {
            void toggleQuickFullscreenStream(currentGetConfig());
        }
    };

    (window as any).__csbStreamToggle = trigger;

    let nativeRegistered = false;
    try {
        const discordUtils = (globalThis as any).DiscordNative?.nativeModules?.requireModule?.("discord_utils");
        const combos = parseShortcutToDiscordCombos(shortcut);
        if (discordUtils?.inputEventRegister && combos.length > 0) {
            discordUtils.inputEventRegister(CSB_BIND_ID, combos[0], trigger, {
                focused: true,
                blurred: true,
                keydown: true,
                keyup: false
            });
            if (combos[1]) {
                discordUtils.inputEventRegister(CSB_BIND_ID_ALT, combos[1], trigger, {
                    focused: true,
                    blurred: true,
                    keydown: true,
                    keyup: false
                });
            }
            nativeRegistered = true;
        }
    } catch (err) {
        logger.warn("discord_utils kısayol kaydı başarısız:", err);
    }

    if (!nativeRegistered) {
        const native = getNativeHelper();
        await native?.registerFallbackShortcut?.(toElectronAccelerator(shortcut)).catch(() => false);
    }
}

export async function unregisterCsbGlobalHotkey(): Promise<void> {
    currentGetConfig = null;
    delete (window as any).__csbStreamToggle;

    try {
        const discordUtils = (globalThis as any).DiscordNative?.nativeModules?.requireModule?.("discord_utils");
        discordUtils?.inputEventUnregister?.(CSB_BIND_ID);
        discordUtils?.inputEventUnregister?.(CSB_BIND_ID_ALT);
    } catch {
        // Ignore
    }

    try {
        const native = getNativeHelper();
        await native?.unregisterFallbackShortcut?.();
    } catch {
        // Ignore
    }
}
