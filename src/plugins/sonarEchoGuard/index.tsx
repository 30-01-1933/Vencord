/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { Logger } from "@utils/Logger";
import definePlugin, { PluginNative } from "@utils/types";
import { Menu, showToast, UserStore } from "@webpack/common";

import { settings } from "./settings";
import managedStyle from "./styles.css?managed";

const logger = new Logger("SonarEchoGuard");
const pendingTimers = new Set<number>();

function getNativeHelper(): PluginNative<typeof import("./native")> | null {
    return (VencordNative?.pluginHelpers as any)?.SonarEchoGuard ?? null;
}

function clearPendingTimers(): void {
    for (const id of pendingTimers) {
        window.clearTimeout(id);
    }
    pendingTimers.clear();
}

function scheduleCheck(delayMs: number, mute: boolean, silentIfMissing = true): void {
    const id = window.setTimeout(() => {
        pendingTimers.delete(id);
        void enforceDiscordMute(mute, silentIfMissing);
    }, delayMs);
    pendingTimers.add(id);
}

function isOwnStreamEvent(data: { streamKey?: string; }): boolean {
    const userId = UserStore?.getCurrentUser?.()?.id;
    if (!userId || !data?.streamKey) return false;
    return data.streamKey.endsWith(userId);
}

async function enforceDiscordMute(mute: boolean, silentIfMissing = true): Promise<void> {
    const native = getNativeHelper();
    if (!native?.setDiscordSessionMute) {
        if (!silentIfMissing && settings.store.showNotifications) {
            showToast({
                text: "SonarEchoGuard native modülü yüklenmedi. Discord'u tamamen kapatıp açın.",
                variant: "critical"
            });
        }
        return;
    }

    const filter = settings.store.targetDeviceName || "SteelSeries Sonar - Microphone";
    const res = await native.setDiscordSessionMute(filter, mute);

    if (!res.ok) {
        logger.warn("Ses oturumu kontrolü başarısız:", res.error);
        if (!silentIfMissing && settings.store.showNotifications) {
            showToast({ text: res.error ?? "Ses oturumu güncellenemedi.", variant: "critical" });
        }
        return;
    }

    if (res.sessionsFound === 0) {
        if (!silentIfMissing && settings.store.showNotifications) {
            showToast({ text: "Hedef aygıtta aktif Discord ses oturumu yok.", variant: "default" });
        }
        return;
    }

    if (res.changedCount > 0 && settings.store.showNotifications) {
        showToast({
            text: mute
                ? `Yankı önlendi: ${res.deviceName || filter} üzerinde Discord sesi kapatıldı.`
                : `${res.deviceName || filter} üzerinde Discord sesi geri açıldı.`,
            variant: "success"
        });
    } else if (!silentIfMissing && settings.store.showNotifications) {
        showToast({
            text: mute ? "Discord sesi zaten kapalı." : "Discord sesi zaten açık.",
            variant: "default"
        });
    }
}

const streamContextPatch: NavContextMenuPatchCallback = children => {
    if (!settings.store.showInStreamMenu) return;
    children.push(
        <Menu.MenuSeparator key="seg-sep" />,
        <Menu.MenuItem
            id="sonar-echo-guard-mute"
            key="sonar-echo-guard-mute"
            label="Sonar'da Discord Sesini Kapat"
            action={() => void enforceDiscordMute(true, false)}
        />
    );
};

export default definePlugin({
    name: "SonarEchoGuard",
    description: "SteelSeries Sonar (sndvol) üzerinde Discord sesini her yayın açılışında otomatik kapatarak yankı ve çift ses sorununu önler.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Voice", "Utility"],
    settings,
    managedStyle,

    start() {
        if (settings.store.muteOnStartup) {
            scheduleCheck(1500, true, true);
            scheduleCheck(4500, true, true);
        }
        logger.info("SonarEchoGuard başlatıldı.");
    },

    stop() {
        clearPendingTimers();
        logger.info("SonarEchoGuard durduruldu.");
    },

    flux: {
        STREAM_CREATE(data: { streamKey?: string; }) {
            if (!settings.store.muteOnStreamStart || !isOwnStreamEvent(data)) return;
            clearPendingTimers();
            scheduleCheck(1000, true, true);
        },
        STREAM_START(data: { streamKey?: string; }) {
            if (!settings.store.muteOnStreamStart || !isOwnStreamEvent(data)) return;
            clearPendingTimers();
            scheduleCheck(1000, true, true);
        },
        STREAM_DELETE(data: { streamKey?: string; }) {
            if (!settings.store.unmuteOnStreamEnd || !isOwnStreamEvent(data)) return;
            clearPendingTimers();
            scheduleCheck(500, false, true);
        },
        STREAM_STOP(data: { streamKey?: string; }) {
            if (!settings.store.unmuteOnStreamEnd || !isOwnStreamEvent(data)) return;
            clearPendingTimers();
            scheduleCheck(500, false, true);
        }
    },

    contextMenus: {
        "manage-streams": streamContextPatch,
        "stream-context": streamContextPatch
    }
});
