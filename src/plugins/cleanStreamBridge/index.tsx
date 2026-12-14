/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import ErrorBoundary from "@components/ErrorBoundary";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { ApplicationStreamingStore, Menu, UserStore } from "@webpack/common";

import { StreamBridgePanel } from "./components/StreamBridgePanel";
import { settings } from "./settings";
import managedStyle from "./styles.css?managed";
import { startBlackFrameWatchdog, stopBlackFrameWatchdog } from "./utils/blackFrameGuard";
import { cleanupVirtualCapture } from "./utils/captureBridge";

const logger = new Logger("CleanStreamBridge");

const streamBridgeMenuPatch: NavContextMenuPatchCallback = children => {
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

function isOwnStreamEvent(data: { streamKey?: string; }): boolean {
    const userId = UserStore?.getCurrentUser?.()?.id;
    if (!userId || !data?.streamKey) return true;
    return data.streamKey.endsWith(userId);
}

export default definePlugin({
    name: "CleanStreamBridge",
    description: "Sanal capture kartı/kamera yönlendirme, siyah ekran önleyici temiz yayın tarayıcısı ve otomatik siyah kare algılayıcı.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Voice", "Utility"],
    settings,
    managedStyle,

    start() {
        if (ApplicationStreamingStore?.getCurrentUserActiveStream?.()) {
            startBlackFrameWatchdog(settings.store.enableBlackFrameGuard);
        }
        logger.info("CleanStreamBridge başlatıldı.");
    },

    stop() {
        stopBlackFrameWatchdog();
        cleanupVirtualCapture();
        logger.info("CleanStreamBridge durduruldu ve tüm kaynaklar temizlendi.");
    },

    flux: {
        STREAM_CREATE(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            window.setTimeout(() => {
                startBlackFrameWatchdog(settings.store.enableBlackFrameGuard);
            }, 600);
        },
        STREAM_DELETE(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            stopBlackFrameWatchdog();
            cleanupVirtualCapture();
        },
        STREAM_STOP(data: { streamKey?: string; }) {
            if (!isOwnStreamEvent(data)) return;
            stopBlackFrameWatchdog();
            cleanupVirtualCapture();
        }
    },

    contextMenus: {
        "manage-streams": streamBridgeMenuPatch,
        "stream-context": streamBridgeMenuPatch
    }
});
