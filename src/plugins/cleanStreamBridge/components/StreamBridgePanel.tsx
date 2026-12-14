/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import type { BrowserChoice } from "../native";
import { isBlackFrameDetected, resetBlackFrameAlert, subscribeBlackFrame } from "../utils/blackFrameGuard";
import {
    BridgeSourceMode,
    getBridgeMode,
    restoreStandardCapture,
    subscribeBridgeState,
    switchToPrimaryMonitor,
    switchToVirtualCapture
} from "../utils/captureBridge";

const Native = VencordNative.pluginHelpers.CleanStreamBridge as PluginNative<typeof import("../native")>;

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).CleanStreamBridge ?? {};
}

export function StreamBridgePanel() {
    const [collapsed, setCollapsed] = useState(false);
    const [mode, setMode] = useState<BridgeSourceMode>(() => getBridgeMode());
    const [blackFrame, setBlackFrame] = useState<boolean>(() => isBlackFrameDetected());
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const unsubMode = subscribeBridgeState(setMode);
        const unsubBlack = subscribeBlackFrame(setBlackFrame);
        return () => {
            unsubMode();
            unsubBlack();
        };
    }, []);

    const handleToggleBridge = async () => {
        if (busy) return;
        setBusy(true);
        try {
            if (mode === "virtual") {
                await restoreStandardCapture();
            } else {
                const store = getPluginStore();
                const ok = await switchToVirtualCapture(
                    store.selectedDeviceId ?? "",
                    Number(store.bridgeBitrateMbps ?? 20)
                );
                if (ok) resetBlackFrameAlert();
            }
        } finally {
            setBusy(false);
        }
    };

    const handleSwitchPrimaryMonitor = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const ok = await switchToPrimaryMonitor();
            if (ok) resetBlackFrameAlert();
        } finally {
            setBusy(false);
        }
    };

    const handleLaunchCleanBrowser = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const store = getPluginStore();
            const choice: BrowserChoice = store.browserChoice ?? "auto";
            const res = await Native.launchCleanBrowser(choice);
            if (res.ok) {
                showToast({
                    text: `Temiz yayın tarayıcısı başlatıldı: ${res.browserName}`,
                    variant: "success"
                });
                resetBlackFrameAlert();
            } else {
                showToast({
                    text: res.error ?? "Tarayıcı başlatılamadı.",
                    variant: "critical"
                });
            }
        } catch (err: any) {
            showToast({
                text: err?.message ?? "Temiz tarayıcı başlatılırken hata oluştu.",
                variant: "critical"
            });
        } finally {
            setBusy(false);
        }
    };

    const badgeInfo = blackFrame
        ? { label: "Siyah Ekran Uyarısı", cls: "csb-badge csb-badge-warning" }
        : mode === "virtual"
            ? { label: "Sanal Capture Kartı Aktif", cls: "csb-badge csb-badge-virtual" }
            : { label: "Standart Ekran", cls: "csb-badge csb-badge-standard" };

    return (
        <div className="csb-panel" onClick={e => e.stopPropagation()}>
            <div className="csb-header" onClick={() => setCollapsed(c => !c)}>
                <div className="csb-header-left">
                    <span className="csb-chevron">{collapsed ? "▶" : "▼"}</span>
                    <span className="csb-title">Yayın Köprüsü (CleanStreamBridge)</span>
                </div>
                <span className={badgeInfo.cls}>{badgeInfo.label}</span>
            </div>

            {!collapsed && (
                <div className="csb-body">
                    {blackFrame && (
                        <div className="csb-warning-card">
                            <div className="csb-warning-title">Siyah Ekran Algılandı</div>
                            <div className="csb-warning-desc">
                                Giden video karesi siyah görünüyor (tarayıcı GPU katmanı veya donanım DRM koruması kaynaklı olabilir). Hızlı kurtarma seçenekleri:
                            </div>
                            <div className="csb-recovery-list">
                                <button
                                    type="button"
                                    className="csb-btn csb-btn-primary"
                                    disabled={busy}
                                    onClick={() => void handleToggleBridge()}
                                >
                                    Sanal Capture Kartına Geç
                                </button>
                                <button
                                    type="button"
                                    className="csb-btn"
                                    disabled={busy}
                                    onClick={() => void handleSwitchPrimaryMonitor()}
                                >
                                    Tam Ekran Monitöre Geç
                                </button>
                                <button
                                    type="button"
                                    className="csb-btn"
                                    disabled={busy}
                                    onClick={() => void handleLaunchCleanBrowser()}
                                >
                                    Temiz Tarayıcı Penceresi Aç
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="csb-actions">
                        <button
                            type="button"
                            className={`csb-btn ${mode === "virtual" ? "csb-btn-danger" : "csb-btn-primary"}`}
                            disabled={busy}
                            onClick={() => void handleToggleBridge()}
                        >
                            {mode === "virtual"
                                ? "Standart Ekran Yakalamaya Dön"
                                : "Sanal Capture Kartına Geç"}
                        </button>

                        <button
                            type="button"
                            className="csb-btn"
                            disabled={busy}
                            onClick={() => void handleLaunchCleanBrowser()}
                        >
                            Temiz Yayın Tarayıcısı Başlat
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
