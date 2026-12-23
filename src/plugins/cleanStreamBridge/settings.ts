/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { CsbBrowserLauncher, CsbKeybindRecorder, CsbMonitorSelector } from "./components/SettingsComponents";

export const settings = definePluginSettings({
    browserLauncher: {
        type: OptionType.COMPONENT,
        component: CsbBrowserLauncher
    },
    hotkeyRecorder: {
        type: OptionType.COMPONENT,
        component: CsbKeybindRecorder
    },
    monitorSelector: {
        type: OptionType.COMPONENT,
        component: CsbMonitorSelector
    },
    hotkey: {
        type: OptionType.STRING,
        description: "Tam ekran yayın kısayol tuşu",
        default: "",
        hidden: true
    },
    selectedMonitorId: {
        type: OptionType.STRING,
        description: "Seçili monitör kimliği",
        default: "",
        hidden: true
    },
    includeSystemAudio: {
        type: OptionType.BOOLEAN,
        description: "Hızlı Tam Ekran Yayınında Sistem Sesini Dahil Et",
        default: true
    },
    browserChoice: {
        type: OptionType.SELECT,
        description: "Temiz Yayın Tarayıcısı (MPO / DirectComposition siyah ekran önleme)",
        options: [
            { label: "Otomatik Algıla", value: "auto", default: true },
            { label: "Google Chrome", value: "chrome" },
            { label: "Microsoft Edge", value: "edge" },
            { label: "Brave", value: "brave" },
            { label: "Mozilla Firefox", value: "firefox" }
        ]
    },
    enableBlackFrameGuard: {
        type: OptionType.BOOLEAN,
        description: "Otomatik Siyah Ekran Algılayıcı (isteğe bağlı — yayın akışını periyodik kontrol eder)",
        default: false
    },
    showInStreamMenu: {
        type: OptionType.BOOLEAN,
        description: "Aktif yayın menüsünde CleanStreamBridge panelini göster",
        default: true
    },
    showInChannelMenu: {
        type: OptionType.BOOLEAN,
        description: "Ses kanalı sağ tık menüsünde 'Temiz Yayın Tarayıcısı Başlat' seçeneğini göster",
        default: true
    },
    showInGoLiveModal: {
        type: OptionType.BOOLEAN,
        description: "Ekran paylaşımı penceresinde 'Temiz Yayın Tarayıcısı Başlat' butonunu göster",
        default: true
    }
});
