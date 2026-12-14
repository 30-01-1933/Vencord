/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { OptionType } from "@utils/types";

import { VirtualDeviceSelector } from "./components/SettingsComponents";

export const settings = definePluginSettings({
    deviceSelector: {
        type: OptionType.COMPONENT,
        component: VirtualDeviceSelector
    },
    selectedDeviceId: {
        type: OptionType.STRING,
        description: "Seçili sanal capture cihaz kimliği",
        default: "",
        hidden: true
    },
    bridgeBitrateMbps: {
        type: OptionType.SLIDER,
        description: "Köprü Yayın Bitrate (Mbps) — Sanal Capture Kartı aktarımı için hedef bitrate",
        default: 20,
        markers: [5, 10, 15, 20, 30, 40, 50],
        stickToMarkers: false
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
        description: "Otomatik Siyah Ekran Algılayıcı (yayın sırasında 1.5 sn aralıkla siyah kare kontrolü)",
        default: true
    }
});
