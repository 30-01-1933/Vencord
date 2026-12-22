/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

import type { AudioDeviceInfo } from "../native";

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.SonarEchoGuard ?? null;
}

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).SonarEchoGuard ?? {};
}

export function AudioDeviceSelector() {
    const store = getPluginStore();
    const [devices, setDevices] = useState<AudioDeviceInfo[]>([]);
    const [targetName, setTargetName] = useState<string>(
        () => store.targetDeviceName ?? "SteelSeries Sonar - Microphone"
    );
    const [statusLabel, setStatusLabel] = useState<string>("Kontrol edilmedi");
    const [statusKind, setStatusKind] = useState<"muted" | "unmuted" | "empty">("empty");
    const [busy, setBusy] = useState(false);

    const refreshStatus = async (filter: string) => {
        const native = getNativeHelper();
        if (!native?.getDiscordSessionStatus) {
            setStatusKind("empty");
            setStatusLabel("Native modül yüklenmedi (Discord'u tamamen kapatıp açın)");
            return;
        }
        const st = await native.getDiscordSessionStatus(filter);
        if (!st.ok) {
            setStatusKind("empty");
            setStatusLabel(st.error ?? "Durum alınamadı");
            return;
        }
        if (!st.found) {
            setStatusKind("empty");
            setStatusLabel("Bu aygıtta aktif Discord ses oturumu yok");
            return;
        }
        if (st.isMuted) {
            setStatusKind("muted");
            setStatusLabel("Discord Sesi Kapalı (Yankı Korumalı)");
        } else {
            setStatusKind("unmuted");
            setStatusLabel("Discord Sesi Açık (Yankı Riski!)");
        }
    };

    const loadDevices = async () => {
        setBusy(true);
        try {
            const native = getNativeHelper();
            if (!native?.listAudioDevices) {
                setStatusLabel("Native modül yüklenmedi (Discord'u tamamen kapatıp açın)");
                return;
            }
            const list = await native.listAudioDevices();
            setDevices(list);
            const activeFilter = store.targetDeviceName ?? "SteelSeries Sonar - Microphone";
            await refreshStatus(activeFilter);
        } finally {
            setBusy(false);
        }
    };

    const handleMuteNow = async () => {
        setBusy(true);
        try {
            const native = getNativeHelper();
            if (!native?.setDiscordSessionMute) {
                showToast({
                    text: "Native modül henüz yüklenmedi. Discord'u tamamen kapatıp açın.",
                    variant: "critical"
                });
                return;
            }
            const res = await native.setDiscordSessionMute(targetName, true);
            if (!res.ok) {
                showToast({ text: res.error ?? "Ses kapatılamadı.", variant: "critical" });
            } else if (res.sessionsFound === 0) {
                showToast({ text: "Bu aygıtta aktif Discord ses oturumu bulunamadı.", variant: "default" });
            } else if (res.changedCount > 0) {
                showToast({ text: "Discord sesi kapatıldı (yankı önlendi).", variant: "success" });
            } else {
                showToast({ text: "Discord sesi zaten kapalı.", variant: "default" });
            }
            await refreshStatus(targetName);
        } finally {
            setBusy(false);
        }
    };

    useEffect(() => {
        void loadDevices();
    }, []);

    const badgeClass =
        statusKind === "muted"
            ? "seg-badge seg-badge-muted"
            : statusKind === "unmuted"
                ? "seg-badge seg-badge-unmuted"
                : "seg-badge seg-badge-empty";

    return (
        <div className="seg-card">
            <div className="seg-row">
                <div>
                    <Heading tag="h5">Hedef Ses Aygıtı (sndvol Karıştırıcı)</Heading>
                    <Paragraph size="sm">
                        Discord ses oturumunun kapatılacağı aygıtı seçin (varsayılan: SteelSeries Sonar - Microphone).
                    </Paragraph>
                </div>
                <Button size="small" variant="secondary" disabled={busy} onClick={() => void loadDevices()}>
                    Aygıtları Yenile
                </Button>
            </div>

            <select
                className="seg-select"
                value={targetName}
                onChange={e => {
                    const next = e.target.value;
                    store.targetDeviceName = next;
                    setTargetName(next);
                    void refreshStatus(next);
                }}
            >
                <option value="SteelSeries Sonar - Microphone">SteelSeries Sonar - Microphone (Varsayılan)</option>
                {devices
                    .filter(d => !d.name.toLowerCase().includes("steelseries sonar - microphone"))
                    .map(d => (
                        <option key={d.id} value={d.name}>
                            {d.name}
                        </option>
                    ))}
            </select>

            <div className="seg-status-row">
                <span className={badgeClass}>{statusLabel}</span>
                <Button size="small" variant="primary" disabled={busy} onClick={() => void handleMuteNow()}>
                    Şimdi Kontrol Et ve Kapat
                </Button>
            </div>
        </div>
    );
}
