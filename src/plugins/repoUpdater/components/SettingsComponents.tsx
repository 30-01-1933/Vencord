/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useState } from "@webpack/common";

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.RepoUpdater ?? null;
}

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).RepoUpdater ?? {};
}

export function RepoUpdaterPanel() {
    const [busy, setBusy] = useState(false);
    const [repoDir, setRepoDir] = useState<string>("");
    const [statusKind, setStatusKind] = useState<"idle" | "ok" | "update" | "warn">("idle");
    const [statusText, setStatusText] = useState<string>("Henüz kontrol edilmedi");
    const [commits, setCommits] = useState<string[]>([]);
    const [needsRestart, setNeedsRestart] = useState(false);

    const handleCheck = async () => {
        const native = getNativeHelper();
        if (!native?.checkRepoUpdates) {
            setStatusKind("warn");
            setStatusText("Native modül yüklenmedi (Discord'u tamamen kapatıp açın)");
            return;
        }
        setBusy(true);
        setStatusKind("idle");
        setStatusText("Kontrol ediliyor...");
        try {
            const store = getPluginStore();
            const res = await native.checkRepoUpdates(store.customRepoPath || "");
            if (res.repoDir) setRepoDir(res.repoDir);
            if (!res.ok) {
                setStatusKind("warn");
                setStatusText(res.error ?? "Kontrol başarısız");
                setCommits([]);
                return;
            }
            setCommits(res.commits);
            if (res.behindCount > 0) {
                setStatusKind("update");
                setStatusText(`${res.behindCount} yeni güncelleme var`);
            } else {
                setStatusKind("ok");
                setStatusText("Güncel");
            }
        } finally {
            setBusy(false);
        }
    };

    const handleUpdateAndBuild = async () => {
        const native = getNativeHelper();
        if (!native?.pullAndBuild) {
            showToast({ text: "Native modül yüklenmedi. Discord'u tamamen kapatıp açın.", variant: "critical" });
            return;
        }
        setBusy(true);
        setStatusKind("idle");
        setStatusText("İndiriliyor ve derleniyor...");
        try {
            const store = getPluginStore();
            const res = await native.pullAndBuild(store.customRepoPath || "");
            if (res.repoDir) setRepoDir(res.repoDir);
            if (!res.ok) {
                setStatusKind("warn");
                setStatusText(res.error ?? "Güncelleme başarısız");
                showToast({ text: res.error ?? "Güncelleme başarısız.", variant: "critical" });
                return;
            }
            setCommits([]);
            setNeedsRestart(true);
            setStatusKind("ok");
            setStatusText(
                res.ranInstall
                    ? "Güncellendi (paketler + derleme tamam). Yeniden başlatın!"
                    : "Güncellendi ve derlendi. Yeniden başlatın!"
            );
            showToast({
                text: "Yeni eklentiler/güncellemeler derlendi. Discord'u yeniden başlatabilirsiniz.",
                variant: "success"
            });
        } finally {
            setBusy(false);
        }
    };

    const handleRestart = async () => {
        const native = getNativeHelper();
        if (!native?.restartDiscord) {
            showToast({ text: "Yeniden başlatma modülü bulunamadı.", variant: "critical" });
            return;
        }
        await native.restartDiscord();
    };

    useEffect(() => {
        void handleCheck();
    }, []);

    const badgeCls =
        statusKind === "ok"
            ? "ru-badge ru-badge-ok"
            : statusKind === "update"
                ? "ru-badge ru-badge-update"
                : statusKind === "warn"
                    ? "ru-badge ru-badge-warn"
                    : "ru-badge ru-badge-idle";

    return (
        <div className="ru-card">
            <div className="ru-header">
                <div>
                    <Heading tag="h5">Vencord Repo Güncelleyici</Heading>
                    <Paragraph size="sm">
                        GitHub deponuzdaki yeni eklentileri ve güncellemeleri tek tıkla indirip derler.
                    </Paragraph>
                </div>
                <span className={badgeCls}>{statusText}</span>
            </div>

            {repoDir && <div className="ru-path">Klasör: {repoDir}</div>}

            {commits.length > 0 && (
                <ul className="ru-commits">
                    {commits.map((c, idx) => (
                        <li key={idx}>{c}</li>
                    ))}
                </ul>
            )}

            <div className="ru-actions">
                <Button size="small" variant="secondary" disabled={busy} onClick={() => void handleCheck()}>
                    Güncellemeleri Kontrol Et
                </Button>
                <Button size="small" variant="primary" disabled={busy} onClick={() => void handleUpdateAndBuild()}>
                    Yeni Güncellemeleri Al ve Derle
                </Button>
                <Button
                    size="small"
                    variant={needsRestart ? "dangerPrimary" : "secondary"}
                    disabled={busy}
                    onClick={() => void handleRestart()}
                >
                    Discord'u Yeniden Başlat
                </Button>
            </div>
        </div>
    );
}
