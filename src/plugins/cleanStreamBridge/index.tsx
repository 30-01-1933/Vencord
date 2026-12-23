/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import ErrorBoundary from "@components/ErrorBoundary";
import { Logger } from "@utils/Logger";
import definePlugin, { PluginNative } from "@utils/types";
import { ApplicationStreamingStore, Menu, showToast, UserStore } from "@webpack/common";

import type { BrowserChoice } from "./native";

import { StreamBridgePanel } from "./components/StreamBridgePanel";
import { settings } from "./settings";
import managedStyle from "./styles.css?managed";
import { startBlackFrameWatchdog, stopBlackFrameWatchdog } from "./utils/blackFrameGuard";
import { startFreezeMonitor, stopFreezeMonitor } from "./utils/freezeMonitor";
import { registerCsbGlobalHotkey, unregisterCsbGlobalHotkey } from "./utils/hotkeyController";
import { startModalInjector, stopModalInjector } from "./utils/modalInjector";

const logger = new Logger("CleanStreamBridge");
const pendingTimers = new Set<number>();

function clearPendingTimers(): void {
    for (const id of pendingTimers) {
        window.clearTimeout(id);
    }
    pendingTimers.clear();
}

const streamBridgeMenuPatch: NavContextMenuPatchCallback = children => {
    if (!settings.store.showInStreamMenu) return;
    children.push(
        <Menu.MenuSeparator key="csb-sep" />,
        <Menu.MenuControlItem
            id="clean-stream-bridge-panel"
            key="clean-stream-bridge-panel"
            control={() => (
                <ErrorBoundary noop>
                    <StreamBridgePanel />
                </ErrorBoundary>
            )}
        />
    );
};

const voiceChannelMenuPatch: NavContextMenuPatchCallback = (children, { channel }: { channel?: any; }) => {
    if (!settings.store.showInChannelMenu || !channel?.isVocal?.()) return;
    children.push(
        <Menu.MenuSeparator key="csb-vc-sep" />,
        <Menu.MenuItem
            id="csb-launch-clean-browser"
            key="csb-launch-clean-browser"
            label="Temiz Yayın Tarayıcısı Başlat"
            action={async () => {
                const native = (VencordNative?.pluginHelpers as any)?.CleanStreamBridge as PluginNative<typeof import("./native")> | undefined;
                if (!native?.launchCleanBrowser) {
                    showToast({ text: "Native modül henüz yüklenmedi. Discord'u tamamen kapatıp açın.", variant: "critical" });
                    return;
                }
                const choice = (settings.store.browserChoice ?? "auto") as BrowserChoice;
                const res = await native.launchCleanBrowser(choice);
                showToast({
                    text: res.ok ? `Temiz yayın tarayıcısı başlatıldı: ${res.browserName}` : (res.error ?? "Tarayıcı başlatılamadı."),
                    variant: res.ok ? "success" : "critical"
                });
            }}
        />
    );
};

function isOwnStreamEvent(data: { streamKey?: string; }): boolean {
    const userId = UserStore?.getCurrentUser?.()?.id;
    if (!userId || !data?.streamKey) return false;
    return data.streamKey.endsWith(userId);
}

export default definePlugin({
    name: "CleanStreamBridge",
    description: "Temiz yayın tarayıcısı, hızlı tam ekran yayın kısayolu ve siyah kare algılayıcı.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Voice", "Utility"],
    settings,
    managedStyle,

    start() {
        startModalInjector();

        if (settings.store.hotkey) {
            void registerCsbGlobalHotkey(settings.store.hotkey, () => ({
                shortcut: settings.store.hotkey,
                monitorId: settings.store.selectedMonitorId,
                includeSystemAudio: settings.store.includeSystemAudio
            }));
        }

        if (ApplicationStreamingStore?.getCurrentUserActiveStream?.()) {
            startBlackFrameWatchdog(settings.store.enableBlackFrameGuard);
            startFreezeMonitor();
        }
        logger.info("CleanStreamBridge başlatıldı.");
    },

    stop() {
        clearPendingTimers();
        stopModalInjector();
        void unregisterCsbGlobalHotkey();
        stopBlackFrameWatchdog();
        stopFreezeMonitor();
        logger.info("CleanStreamBridge durduruldu.");
    },

    flux: {
        STREAM_CREATE(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            clearPendingTimers();
            const id = window.setTimeout(() => {
                pendingTimers.delete(id);
                startBlackFrameWatchdog(settings.store.enableBlackFrameGuard);
                startFreezeMonitor();
            }, 600);
            pendingTimers.add(id);
        },
        STREAM_DELETE(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            clearPendingTimers();
            stopBlackFrameWatchdog();
            stopFreezeMonitor();
        },
        STREAM_STOP(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            clearPendingTimers();
            stopBlackFrameWatchdog();
            stopFreezeMonitor();
        }
    },

    contextMenus: {
        "channel-context": voiceChannelMenuPatch,
        "manage-streams": streamBridgeMenuPatch,
        "stream-context": streamBridgeMenuPatch
    }
});
