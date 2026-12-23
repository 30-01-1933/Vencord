/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { AudioDeviceSelector } from "./components/SettingsComponents";

export const settings = definePluginSettings({
    deviceSelector: {
        type: OptionType.COMPONENT,
        component: AudioDeviceSelector
    },
    targetDeviceName: {
        type: OptionType.STRING,
        description: "Hedef Windows ses aygıtı adı",
        default: "SteelSeries Sonar - Microphone",
        hidden: true
    },
    muteOnStreamStart: {
        type: OptionType.BOOLEAN,
        description: "Yayın başladığında Discord ses oturumunu otomatik kontrol et ve kapat",
        default: true
    },
    muteOnStartup: {
        type: OptionType.BOOLEAN,
        description: "Discord açıldığında da otomatik kontrol et ve kapat",
        default: true
    },
    unmuteOnStreamEnd: {
        type: OptionType.BOOLEAN,
        description: "Yayın bittiğinde Discord sesini geri aç",
        default: false
    },
    showNotifications: {
        type: OptionType.BOOLEAN,
        description: "Otomatik ses kapatıldığında bildirim (Toast) göster",
        default: true
    },
    showInStreamMenu: {
        type: OptionType.BOOLEAN,
        description: "Aktif yayın menüsünde 'Sonar'da Discord Sesini Kapat' seçeneğini göster",
        default: true
    }
});
