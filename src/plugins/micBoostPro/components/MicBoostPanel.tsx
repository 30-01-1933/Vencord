/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import { dbToPercent, percentToDb, updateBoostConfig } from "../utils/audioBoost";

const DB_PRESETS = [0, 6, 12, 18, 24, 30, 35];

interface PluginSettingsShape {
    boostPercent?: number;
    boostDb?: number;
    enableLimiter?: boolean;
    enableHighPass?: boolean;
}

function getStore(): PluginSettingsShape {
    const allPlugins = Settings.plugins as Record<string, unknown>;
    return (allPlugins.MicBoostPro as PluginSettingsShape | undefined) ?? {};
}

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    const helpers = VencordNative?.pluginHelpers as Record<string, unknown> | undefined;
    const mod = helpers?.MicBoostPro as PluginNative<typeof import("../native")> | undefined;
    return mod?.getWindowsMicLevel ? mod : null;
}

export function MicBoostPanel() {
    const store = getStore();
    const initialDb = typeof store.boostDb === "number"
        ? Math.min(35, Math.max(0, store.boostDb))
        : Math.min(35, Math.max(0, Math.round(20 * Math.log10(Math.max(1, (store.boostPercent ?? 200) / 100)))));
    const [boostDb, setBoostDb] = useState<number>(initialDb);
    const [winPercent, setWinPercent] = useState<number | null>(null);
    const [winDb, setWinDb] = useState<number | null>(null);
    const [winBusy, setWinBusy] = useState(false);

    useEffect(() => {
        const native = getNativeHelper();
        if (!native) return;
        void native.getWindowsMicLevel().then(res => {
            if (res.ok && typeof res.percent === "number") {
                setWinPercent(res.percent);
                setWinDb(res.db ?? null);
            }
        }).catch(() => { });
    }, []);

    const handleWinSet = async (target: number) => {
        const native = getNativeHelper();
        if (!native?.setWindowsMicLevel) {
            showToast({ text: "Native modül yüklenmedi. Discord'u tamamen kapatıp açın.", variant: "critical" });
            return;
        }
        setWinBusy(true);
        try {
            const res = await native.setWindowsMicLevel(target);
            if (res.ok && typeof res.percent === "number") {
                setWinPercent(res.percent);
                setWinDb(res.db ?? null);
                showToast({
                    text: `Windows mikrofon seviyesi %${res.percent} (${res.db?.toFixed(1) ?? "?"} dB) yapıldı.`,
                    variant: "success"
                });
            } else {
                showToast({ text: res.error ?? "Windows mikrofon seviyesi değiştirilemedi.", variant: "critical" });
            }
        } finally {
            setWinBusy(false);
        }
    };

    const handleDbChange = (val: number) => {
        const clampedDb = Math.min(35, Math.max(0, Math.round(val)));
        const nextPercent = dbToPercent(clampedDb);
        store.boostDb = clampedDb;
        store.boostPercent = nextPercent;
        setBoostDb(clampedDb);
        updateBoostConfig({ enabled: true, percent: nextPercent }, true);
    };

    const currentPercent = dbToPercent(boostDb);

    return (
        <div className="mbp-panel">
            <div className="mbp-header">
                <div>
                    <Heading tag="h5">1. Windows Sistem Mikrofon Seviyesi (Asıl Kazanç)</Heading>
                    <Paragraph size="xs" className="mbp-hint">
                        Discord masaüstü ses motoru Web Audio yerine doğrudan Windows mikrofon seviyesini kullanır. Burası düşükse (%30–%60) karşı taraf sesini %400 yapsa bile az duyulur.
                    </Paragraph>
                </div>
                <span className={`mbp-badge ${winPercent !== null && winPercent < 80 ? "mbp-badge-high" : ""}`}>
                    {winPercent !== null
                        ? `%${winPercent}${winDb !== null ? ` (${winDb.toFixed(1)} dB)` : ""}`
                        : "Okunuyor..."}
                </span>
            </div>

            <div className="mbp-actions">
                <Button size="small" variant="primary" disabled={winBusy} onClick={() => void handleWinSet(100)}>
                    Windows Mikrofonunu %100 Yap
                </Button>
                <Button size="small" variant="secondary" disabled={winBusy} onClick={() => void handleWinSet(80)}>
                    %80 Yap
                </Button>
                <Button size="small" variant="secondary" disabled={winBusy} onClick={() => void handleWinSet(60)}>
                    %60 Yap
                </Button>
            </div>

            <div className="mbp-header">
                <div>
                    <Heading tag="h5">2. Ek Desibel Yükseltme (0 – +35 dB)</Heading>
                    <Paragraph size="xs" className="mbp-hint">
                        Web/tarayıcı katmanında <strong>+35 dB</strong> (~%5623) kazanca kadar temiz yükseltme (Limiter + 75 Hz High-Pass); masaüstünde Discord&apos;un iç <code>setInputVolume</code> değerini günceller.
                    </Paragraph>
                </div>
                <span className={`mbp-badge ${boostDb >= 18 ? "mbp-badge-high" : ""}`}>
                    +{boostDb} dB (%{currentPercent})
                </span>
            </div>

            <div className="mbp-slider-wrap">
                <input
                    className="mbp-slider"
                    type="range"
                    min={0}
                    max={35}
                    step={1}
                    value={boostDb}
                    onChange={e => handleDbChange(Number(e.target.value))}
                />
                <div className="mbp-scale">
                    <span>0 dB (%100)</span>
                    <span>+12 dB (%398)</span>
                    <span>+24 dB (%1585)</span>
                    <span>+35 dB (%5623)</span>
                </div>
            </div>

            <div className="mbp-presets">
                {DB_PRESETS.map(d => (
                    <button
                        key={d}
                        type="button"
                        className={`mbp-preset-btn ${boostDb === d ? "mbp-preset-active" : ""}`}
                        onClick={() => handleDbChange(d)}
                    >
                        {d === 0 ? "0 dB" : `+${d} dB`}
                    </button>
                ))}
            </div>

            <div className="mbp-actions">
                <Button
                    size="small"
                    variant="primary"
                    onClick={() => {
                        updateBoostConfig({ enabled: true, percent: currentPercent }, true);
                        showToast({ text: `Mikrofon ek kazancı +${boostDb} dB (${percentToDb(currentPercent)} / %${currentPercent}) olarak uygulandı.`, variant: "success" });
                    }}
                >
                    Şimdi Uygula
                </Button>
                <Button
                    size="small"
                    variant="secondary"
                    onClick={() => {
                        handleDbChange(0);
                        showToast({ text: "Ek desibel kazancı sıfırlandı (0 dB / %100).", variant: "default" });
                    }}
                >
                    Sıfırla (0 dB)
                </Button>
            </div>
        </div>
    );
}
