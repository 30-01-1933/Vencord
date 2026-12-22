/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Logger } from "@utils/Logger";
import definePlugin, { PluginNative } from "@utils/types";
import { showToast } from "@webpack/common";

import { settings } from "./settings";
import managedStyle from "./styles.css?managed";

const logger = new Logger("RepoUpdater");
let startupTimer: number | null = null;

function getNativeHelper(): PluginNative<typeof import("./native")> | null {
    return (VencordNative?.pluginHelpers as any)?.RepoUpdater ?? null;
}

export default definePlugin({
    name: "RepoUpdater",
    description: "GitHub deponuzdaki yeni eklentileri ve güncellemeleri tek tıkla kontrol eder, indirir, derler ve Discord'u yeniden başlatır.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Utility"],
    settings,
    managedStyle,

    start() {
        if (settings.store.checkOnStartup) {
            startupTimer = window.setTimeout(async () => {
                startupTimer = null;
                const native = getNativeHelper();
                if (!native?.checkRepoUpdates) return;

                const res = await native.checkRepoUpdates(settings.store.customRepoPath || "");
                if (res.ok && res.behindCount > 0 && settings.store.showNotifications) {
                    showToast({
                        text: `Vencord deponda ${res.behindCount} yeni güncelleme var! (Ayarlar → RepoUpdater)`,
                        variant: "default"
                    });
                }
            }, 6000);
        }
        logger.info("RepoUpdater başlatıldı.");
    },

    stop() {
        if (startupTimer !== null) {
            window.clearTimeout(startupTimer);
            startupTimer = null;
        }
        logger.info("RepoUpdater durduruldu.");
    }
});
