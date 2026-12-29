/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { definePluginSettings } from "@api/Settings";
import { Logger } from "@utils/Logger";
import definePlugin, { OptionType } from "@utils/types";

import { MicBoostPanel } from "./components/MicBoostPanel";
import managedStyle from "./styles.css?managed";
import {
    applyNativeInputVolume,
    captureOriginalInputVolume,
    dbToPercent,
    installGetUserMediaHook,
    isInternalVolumeChange,
    restoreOriginalInputVolume,
    uninstallGetUserMediaHook,
    updateBoostConfig
} from "./utils/audioBoost";

const logger = new Logger("MicBoostPro");

let reapplyTimer: ReturnType<typeof setTimeout> | null = null;

function clearReapplyTimer(): void {
    if (reapplyTimer !== null) {
        clearTimeout(reapplyTimer);
        reapplyTimer = null;
    }
}

function scheduleReapply(delayMs = 400): void {
    clearReapplyTimer();
    reapplyTimer = setTimeout(() => {
        reapplyTimer = null;
        applyNativeInputVolume(settings.store.boostPercent ?? 200);
    }, delayMs);
}

const settings = definePluginSettings({
    panel: {
        type: OptionType.COMPONENT,
        description: "Mikrofon ses yükseltme kontrol paneli",
        component: MicBoostPanel
    },
    boostDb: {
        type: OptionType.NUMBER,
        description: "Ek mikrofon kazancı (0 - 35 dB)",
        default: 6,
        hidden: true,
        onChange(val: number) {
            updateBoostConfig({ percent: dbToPercent(val) }, true);
        }
    },
    boostPercent: {
        type: OptionType.NUMBER,
        description: "Hedef mikrofon yükseltme yüzdesi (100 - 5623)",
        default: 200,
        hidden: true,
        onChange(val: number) {
            updateBoostConfig({ percent: val }, true);
        }
    },
    enableLimiter: {
        type: OptionType.BOOLEAN,
        description: "Kırpılma / patlama önleyici (Limiter) — yüksek seslerde cızırtıyı ve bozulmayı engeller",
        default: true,
        onChange(val: boolean) {
            updateBoostConfig({ enableLimiter: val }, false);
        }
    },
    enableHighPass: {
        type: OptionType.BOOLEAN,
        description: "Dip uğultu filtresi (75 Hz High-Pass) — masa titreşimi ve kalın dip gürültüsünü keser",
        default: true,
        onChange(val: boolean) {
            updateBoostConfig({ enableHighPass: val }, false);
        }
    },
    keepBoostInVoice: {
        type: OptionType.BOOLEAN,
        description: "Ses kanalına girildiğinde veya Discord sıfırlamaya çalıştığında ek dB seviyesini koru",
        default: true
    }
});

export default definePlugin({
    name: "MicBoostPro",
    description: "Mikrofon sesini kaliteyi bozmadan (Limiter + High-Pass) +35 dB'e kadar yükseltir ve Windows sistem mikrofon seviyesini kontrol eder.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Voice", "Utility"],
    settings,
    managedStyle,

    flux: {
        VOICE_CHANNEL_SELECT() {
            if (settings.store.keepBoostInVoice) {
                scheduleReapply(600);
            }
        },
        AUDIO_INPUT_INITIALIZED() {
            if (settings.store.keepBoostInVoice) {
                scheduleReapply(350);
            }
        },
        AUDIO_SET_INPUT_VOLUME(event: { volume?: number; }) {
            if (!settings.store.keepBoostInVoice || isInternalVolumeChange()) return;
            const target = settings.store.boostPercent ?? 200;
            // If Discord clamps our boosted value back to 100 on its own, re-apply cleanly
            if (target > 100 && typeof event.volume === "number" && event.volume <= 100) {
                scheduleReapply(250);
            }
        }
    },

    start() {
        captureOriginalInputVolume();
        updateBoostConfig(
            {
                enabled: true,
                percent: settings.store.boostPercent ?? 200,
                enableLimiter: settings.store.enableLimiter ?? true,
                enableHighPass: settings.store.enableHighPass ?? true
            },
            true
        );
        installGetUserMediaHook();
        scheduleReapply(800);
        logger.info(`MicBoostPro başlatıldı (%${settings.store.boostPercent ?? 200}).`);
    },

    stop() {
        clearReapplyTimer();
        uninstallGetUserMediaHook();
        restoreOriginalInputVolume();
        logger.info("MicBoostPro durduruldu ve mikrofon seviyesi geri yüklendi.");
    }
});
