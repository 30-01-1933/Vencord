/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { RepoUpdaterPanel } from "./components/SettingsComponents";

export const settings = definePluginSettings({
    updaterPanel: {
        type: OptionType.COMPONENT,
        component: RepoUpdaterPanel
    },
    customRepoPath: {
        type: OptionType.STRING,
        description: "İsteğe bağlı özel Vencord Git klasör yolu (boş bırakılırsa otomatik bulunur)",
        default: ""
    },
    checkOnStartup: {
        type: OptionType.BOOLEAN,
        description: "Discord açılışında yeni güncelleme olup olmadığını otomatik kontrol et",
        default: true
    },
    showNotifications: {
        type: OptionType.BOOLEAN,
        description: "Yeni güncelleme bulunduğunda bildirim (Toast) göster",
        default: true
    }
});
