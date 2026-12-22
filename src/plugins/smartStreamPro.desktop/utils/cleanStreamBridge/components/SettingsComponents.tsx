/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import type { BrowserChoice } from "../native";
import { getAvailableMonitors, MonitorSource, registerCsbGlobalHotkey } from "../utils/hotkeyController";

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.CleanStreamBridge ?? null;
}

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).CleanStreamBridge ?? {};
}

function formatKeyEvent(e: KeyboardEvent): string | null {
    const ignored = new Set(["Control", "Shift", "Alt", "Meta"]);
    if (ignored.has(e.key)) return null;

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("Ctrl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");

    let mainKey = e.key.toUpperCase();
    if (e.code?.startsWith("Key")) mainKey = e.code.slice(3);
    else if (e.code?.startsWith("Digit")) mainKey = e.code.slice(5);
    else if (mainKey === " ") mainKey = "Space";
    else if (mainKey === "ESCAPE") mainKey = "Escape";
    else if (mainKey.startsWith("ARROW")) mainKey = mainKey.replace("ARROW", "");

    parts.push(mainKey);
    return parts.join("+");
}

export function CsbBrowserLauncher() {
    const [busy, setBusy] = useState(false);

    const handleLaunch = async () => {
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
                showToast({ text: `Temiz yayın tarayıcısı başlatıldı: ${res.browserName}`, variant: "success" });
            } else {
                showToast({ text: res.error ?? "Tarayıcı başlatılamadı.", variant: "critical" });
            }
        } catch (err: any) {
            showToast({ text: err?.message ?? "Tarayıcı başlatılırken hata oluştu.", variant: "critical" });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="csb-setting-card">
            <div className="csb-setting-row">
                <div>
                    <Heading tag="h5">Temiz Yayın Tarayıcısı</Heading>
                    <Paragraph size="sm">
                        Yayın açmadan önce siyah ekran önleyici temiz tarayıcı penceresini buradan başlatabilirsiniz.
                    </Paragraph>
                </div>
                <Button size="small" variant="primary" disabled={busy} onClick={() => void handleLaunch()}>
                    Temiz Yayın Tarayıcısı Başlat
                </Button>
            </div>
        </div>
    );
}

export function CsbKeybindRecorder() {
    const store = getPluginStore();
    const [hotkey, setHotkey] = useState<string>(() => store.hotkey ?? "");
    const [recording, setRecording] = useState(false);

    useEffect(() => {
        if (!recording) return;

        const onKeyDown = (e: KeyboardEvent) => {
            e.preventDefault();
            e.stopPropagation();

            if (e.key === "Escape") {
                setRecording(false);
                return;
            }

            const formatted = formatKeyEvent(e);
            if (!formatted) return;

            store.hotkey = formatted;
            setHotkey(formatted);
            setRecording(false);
            void registerCsbGlobalHotkey(formatted, () => ({
                shortcut: store.hotkey ?? "",
                monitorId: store.selectedMonitorId ?? "",
                includeSystemAudio: store.includeSystemAudio ?? true
            }));
        };

        window.addEventListener("keydown", onKeyDown, true);
        return () => window.removeEventListener("keydown", onKeyDown, true);
    }, [recording]);

    return (
        <div className="csb-setting-card">
            <div className="csb-setting-row">
                <div>
                    <Heading tag="h5">Hızlı Tam Ekran Yayın Kısayolu (Global)</Heading>
                    <Paragraph size="sm">
                        Tek tuşla veya tuş kombinasyonuyla (ör. F7, Alt+O) tam ekran yayınını başlatıp durdurur.
                    </Paragraph>
                </div>
                <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                    <Button
                        size="small"
                        variant={recording ? "dangerPrimary" : "primary"}
                        onClick={() => setRecording(r => !r)}
                    >
                        {recording ? "Tuşa Basın... (ESC)" : `Kısayol: ${hotkey || "Atanmadı"}`}
                    </Button>
                    {hotkey && (
                        <Button
                            size="small"
                            variant="secondary"
                            onClick={() => {
                                store.hotkey = "";
                                setHotkey("");
                                void registerCsbGlobalHotkey("", () => ({
                                    shortcut: "",
                                    monitorId: store.selectedMonitorId ?? "",
                                    includeSystemAudio: store.includeSystemAudio ?? true
                                }));
                            }}
                        >
                            Temizle
                        </Button>
                    )}
                </div>
            </div>
        </div>
    );
}

export function CsbMonitorSelector() {
    const store = getPluginStore();
    const [selectedMonitorId, setSelectedMonitorId] = useState<string>(() => store.selectedMonitorId ?? "");
    const [monitors, setMonitors] = useState<MonitorSource[]>([]);
    const [loading, setLoading] = useState(true);

    const loadMonitors = async () => {
        setLoading(true);
        const list = await getAvailableMonitors();
        setMonitors(list);
        if (!store.selectedMonitorId && list.length > 0) {
            store.selectedMonitorId = list[0].id;
            setSelectedMonitorId(list[0].id);
        }
        setLoading(false);
    };

    useEffect(() => {
        void loadMonitors();
    }, []);

    return (
        <div className="csb-setting-card">
            <div className="csb-setting-row">
                <div>
                    <Heading tag="h5">Ön Seçili Monitör</Heading>
                    <Paragraph size="sm">
                        Hızlı kısayol ile doğrudan paylaşılacak ekranı seçin.
                    </Paragraph>
                </div>
                <Button size="small" variant="secondary" onClick={() => void loadMonitors()}>
                    Ekranları Yenile
                </Button>
            </div>

            {loading ? (
                <Paragraph size="sm">Monitörler taranıyor...</Paragraph>
            ) : monitors.length === 0 ? (
                <Paragraph size="sm">Yakalanabilir monitör bulunamadı.</Paragraph>
            ) : (
                <div className="csb-monitor-grid">
                    {monitors.map(m => {
                        const isSelected = selectedMonitorId === m.id || (!selectedMonitorId && m.index === 1);
                        return (
                            <button
                                key={m.id}
                                type="button"
                                className={`csb-monitor-card ${isSelected ? "csb-monitor-selected" : ""}`}
                                onClick={() => {
                                    store.selectedMonitorId = m.id;
                                    setSelectedMonitorId(m.id);
                                }}
                            >
                                {m.thumbnailDataUrl ? (
                                    <img src={m.thumbnailDataUrl} alt={m.name} className="csb-monitor-thumb" />
                                ) : (
                                    <div className="csb-monitor-thumb csb-monitor-placeholder">Ekran {m.index}</div>
                                )}
                                <div className="csb-monitor-meta">
                                    <span className="csb-monitor-name">{m.index}. {m.name}</span>
                                    <span className="csb-monitor-res">{m.resolution}</span>
                                </div>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
