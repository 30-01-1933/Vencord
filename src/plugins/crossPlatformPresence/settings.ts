/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { ApiKeysAndWatchlistPanel } from "./components/SettingsComponents";

export const settings = definePluginSettings({
    panel: {
        type: OptionType.COMPONENT,
        component: ApiKeysAndWatchlistPanel
    },
    steamApiKey: {
        type: OptionType.STRING,
        description: "Steam Web API Key",
        default: "",
        hidden: true
    },
    xboxClientId: {
        type: OptionType.STRING,
        description: "İsteğe bağlı özel Azure/Microsoft OAuth Client ID",
        default: "",
        hidden: true
    },
    watchlistJson: {
        type: OptionType.STRING,
        description: "Cross-Platform takip listesi (JSON)",
        default: "{}",
        hidden: true
    },
    enableEpicExperimental: {
        type: OptionType.BOOLEAN,
        description: "Epic Games (Deneysel — şu an resmi açık presence API'si olmadığı için pasif)",
        default: false
    }
});
