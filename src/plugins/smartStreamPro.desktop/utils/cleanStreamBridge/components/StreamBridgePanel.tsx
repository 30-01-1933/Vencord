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
import { switchToPrimaryMonitor } from "../utils/captureBridge";

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.CleanStreamBridge ?? null;
}

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).CleanStreamBridge ?? {};
}

export function StreamBridgePanel() {
    const [collapsed, setCollapsed] = useState(false);
    const [blackFrame, setBlackFrame] = useState<boolean>(() => isBlackFrameDetected());
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        return subscribeBlackFrame(setBlackFrame);
    }, []);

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
            const native = getNativeHelper();
            if (!native?.launchCleanBrowser) {
                showToast({
                    text: "Native tarayıcı modülü henüz yüklenmedi. Lütfen Discord'u sistem tepsisinden tamamen kapatıp yeniden açın.",
                    variant: "critical"
                });
                return;
            }
            const store = getPluginStore();
            const choice: BrowserChoice = store.browserChoice ?? "auto";
            const res = await native.launchCleanBrowser(choice);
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
        : { label: "Hazır", cls: "csb-badge csb-badge-standard" };

    return (
        <div className="csb-panel" onClick={e => e.stopPropagation()}>
            <div className="csb-header" onClick={() => setCollapsed(c => !c)}>
                <div className="csb-header-left">
                    <span className="csb-chevron">{collapsed ? "▶" : "▼"}</span>
                    <span className="csb-title">Temiz Yayın (CleanStreamBridge)</span>
                </div>
                <span className={badgeInfo.cls}>{badgeInfo.label}</span>
            </div>

            {!collapsed && (
                <div className="csb-body">
                    {blackFrame && (
                        <div className="csb-warning-card">
                            <div className="csb-warning-title">Siyah Ekran Algılandı</div>
                            <div className="csb-warning-desc">
                                Giden video karesi siyah görünüyor (tarayıcı GPU katmanı kaynaklı olabilir). Hızlı kurtarma seçenekleri:
                            </div>
                            <div className="csb-recovery-list">
                                <button
                                    type="button"
                                    className="csb-btn csb-btn-primary"
                                    disabled={busy}
                                    onClick={() => void handleLaunchCleanBrowser()}
                                >
                                    Temiz Tarayıcı Penceresi Aç
                                </button>
                                <button
                                    type="button"
                                    className="csb-btn"
                                    disabled={busy}
                                    onClick={() => void handleSwitchPrimaryMonitor()}
                                >
                                    Tam Ekran Monitöre Geç
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="csb-actions">
                        <button
                            type="button"
                            className="csb-btn csb-btn-primary"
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
