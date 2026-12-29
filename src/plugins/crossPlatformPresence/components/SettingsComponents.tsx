/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { React, showToast, useEffect, useState, UserStore } from "@webpack/common";

import type { LinkedAccounts, RiotAccountStatus, WatchlistMap, XboxAuthStatus } from "../types";
import {
    getNativeHelper,
    hasAnyLinkedAccount,
    parseWatchlist,
    refreshCrossPlatformPresences,
    serializeWatchlist
} from "../utils/presenceManager";
import { openLinkAccountModal } from "./LinkAccountModal";

interface PluginSettingsShape {
    steamApiKey?: string;
    xboxClientId?: string;
    watchlistJson?: string;
}

function getStore(): PluginSettingsShape {
    const allPlugins = Settings.plugins as Record<string, unknown>;
    return (allPlugins.CrossPlatformPresence as PluginSettingsShape | undefined) ?? {};
}

export function ApiKeysAndWatchlistPanel() {
    const store = getStore();
    const [steamApiKey, setSteamApiKey] = useState(store.steamApiKey ?? "");
    const [xboxClientId, setXboxClientId] = useState(store.xboxClientId ?? "");
    const [xboxStatus, setXboxStatus] = useState<XboxAuthStatus>({
        connected: false,
        needsReauth: false,
        safeStorageAvailable: true
    });
    const [riotAccounts, setRiotAccounts] = useState<RiotAccountStatus[]>([]);
    const [watchlist, setWatchlist] = useState<WatchlistMap>(() => parseWatchlist(store.watchlistJson ?? "{}"));
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const native = getNativeHelper();
        if (native?.getXboxAuthStatus) {
            void native.getXboxAuthStatus().then(setXboxStatus).catch(() => { });
        }
        if (native?.getRiotAccountsStatus) {
            void native.getRiotAccountsStatus().then(setRiotAccounts).catch(() => { });
        }
    }, []);

    const persistWatchlist = (next: WatchlistMap) => {
        store.watchlistJson = serializeWatchlist(next);
        setWatchlist(next);
    };

    const handleSaveAccount = (userId: string, accounts: LinkedAccounts) => {
        const next: WatchlistMap = { ...watchlist };
        if (hasAnyLinkedAccount(accounts)) {
            next[userId] = accounts;
        } else {
            delete next[userId];
        }
        persistWatchlist(next);
    };

    const handleRemoveAccount = (userId: string) => {
        const next: WatchlistMap = { ...watchlist };
        delete next[userId];
        persistWatchlist(next);
    };

    const handleXboxConnect = async () => {
        const native = getNativeHelper();
        if (!native?.startXboxOAuthLogin) {
            showToast({ text: "Native modül yüklenmedi. Discord'u tamamen kapatıp açın.", variant: "critical" });
            return;
        }
        setBusy(true);
        try {
            const st = await native.startXboxOAuthLogin(xboxClientId);
            setXboxStatus(st);
            if (st.connected) {
                showToast({
                    text: `Xbox hesabı bağlandı${st.gamertag ? `: ${st.gamertag}` : "!"}`,
                    variant: "success"
                });
            } else if (st.error) {
                showToast({ text: st.error, variant: "critical" });
            }
        } finally {
            setBusy(false);
        }
    };

    const handleXboxDisconnect = async () => {
        const native = getNativeHelper();
        if (!native?.disconnectXboxAccount) return;
        setBusy(true);
        try {
            const st = await native.disconnectXboxAccount();
            setXboxStatus(st);
            showToast({ text: "Xbox hesap bağlantısı kesildi.", variant: "default" });
        } finally {
            setBusy(false);
        }
    };

    const handleRiotAddAccount = async () => {
        const native = getNativeHelper();
        if (!native?.addRiotAccount) {
            showToast({ text: "Native modül yüklenmedi. Discord'u tamamen kapatıp açın.", variant: "critical" });
            return;
        }
        setBusy(true);
        try {
            const res = await native.addRiotAccount();
            setRiotAccounts(res.accounts ?? []);
            if (res.addedLabel) {
                showToast({ text: `Riot hesabı eklendi: ${res.addedLabel}`, variant: "success" });
            } else if (res.error) {
                showToast({ text: res.error, variant: "critical" });
            }
        } finally {
            setBusy(false);
        }
    };

    const handleRiotRemoveAccount = async (accountId: string) => {
        const native = getNativeHelper();
        if (!native?.removeRiotAccount) return;
        setBusy(true);
        try {
            const res = await native.removeRiotAccount(accountId);
            setRiotAccounts(res.accounts ?? []);
            showToast({ text: "Riot hesabı kaldırıldı.", variant: "default" });
        } finally {
            setBusy(false);
        }
    };

    const handleTestRefresh = async () => {
        if (busy) return;
        setBusy(true);
        try {
            const res = await refreshCrossPlatformPresences(steamApiKey, xboxClientId, watchlist, true);
            if (!res.ok) {
                showToast({ text: res.warnings[0] ?? "Yenileme başarısız.", variant: "critical" });
            } else if (res.warnings.length > 0) {
                showToast({ text: `Güncellendi (uyarı: ${res.warnings.join(" | ")})`, variant: "default" });
            } else {
                showToast({ text: "Platform durumları yenilendi.", variant: "success" });
            }
            const native = getNativeHelper();
            if (native?.getXboxAuthStatus) {
                void native.getXboxAuthStatus().then(setXboxStatus).catch(() => { });
            }
            if (native?.getRiotAccountsStatus) {
                void native.getRiotAccountsStatus().then(setRiotAccounts).catch(() => { });
            }
        } finally {
            setBusy(false);
        }
    };

    const entries = Object.entries(watchlist);

    return (
        <div className="cpp-settings-stack">
            <div className="cpp-card">
                <Heading tag="h5">Steam Web API Key</Heading>
                <input
                    className="cpp-input"
                    type="password"
                    value={steamApiKey}
                    placeholder="Steam Web API Key yapıştırın"
                    onChange={e => {
                        const val = e.target.value.trim();
                        store.steamApiKey = val;
                        setSteamApiKey(val);
                    }}
                />
                <Paragraph size="xs" className="cpp-hint">
                    1 dakikada ücretsiz almak için: <strong>steamcommunity.com/dev/apikey</strong> adresine girip herhangi bir alan adı (ör. <code>localhost</code>) yazarak anahtarınızı kopyalayın.
                </Paragraph>
            </div>

            <div className="cpp-card">
                <div className="cpp-card-header">
                    <div>
                        <Heading tag="h5">Xbox Live (Doğrudan Microsoft OAuth2)</Heading>
                        <Paragraph size="xs" className="cpp-hint">
                            Üçüncü parti site veya Xbox PC uygulaması gerekmez. Token yalnızca Electron <code>safeStorage</code> ile şifrelenip saklanır.
                        </Paragraph>
                    </div>
                    <span className={`cpp-status-pill ${xboxStatus.connected ? "cpp-status-ok" : xboxStatus.needsReauth ? "cpp-status-warn" : "cpp-status-idle"}`}>
                        {xboxStatus.connected
                            ? `Bağlı: ${xboxStatus.gamertag || "Xbox Hesabı"}`
                            : xboxStatus.needsReauth
                                ? "Yeniden Giriş Gerekli"
                                : "Bağlı Değil"}
                    </span>
                </div>

                {!xboxStatus.safeStorageAvailable && (
                    <Paragraph size="xs" className="cpp-hint">
                        Uyarı: Electron <code>safeStorage</code> şifreleme bu sistemde kullanılamıyor; refresh token güvenli olarak saklanamaz.
                    </Paragraph>
                )}

                <div className="cpp-watch-actions">
                    <Button size="small" variant="primary" disabled={busy} onClick={() => void handleXboxConnect()}>
                        {xboxStatus.connected || xboxStatus.needsReauth
                            ? "Yeniden Giriş Yap"
                            : "Xbox Hesabını Bağla (Microsoft Girişi)"}
                    </Button>
                    {(xboxStatus.connected || xboxStatus.needsReauth) && (
                        <Button size="small" variant="dangerPrimary" disabled={busy} onClick={() => void handleXboxDisconnect()}>
                            Bağlantıyı Kes
                        </Button>
                    )}
                </div>

                <input
                    className="cpp-input"
                    type="text"
                    value={xboxClientId}
                    placeholder="İsteğe bağlı özel Azure Client ID (boş bırakabilirsiniz)"
                    onChange={e => {
                        const val = e.target.value.trim();
                        store.xboxClientId = val;
                        setXboxClientId(val);
                    }}
                />
            </div>

            <div className="cpp-card">
                <div className="cpp-card-header">
                    <div>
                        <Heading tag="h5">Riot Games (Çoklu Hesap — Bulut + Yerel)</Heading>
                        <Paragraph size="xs" className="cpp-hint">
                            Riot Client açıksa yerel <code>lockfile</code> (zengin maç/skor detayı) öncelikli kullanılır. Kapalıyken eklediğin Riot hesaplarının bulut arkadaş listeleri (XMPP) sorgulanır; tokenlar <code>safeStorage</code> ile şifrelenir.
                        </Paragraph>
                    </div>
                    <Button size="small" variant="primary" disabled={busy} onClick={() => void handleRiotAddAccount()}>
                        Riot Hesabı Ekle
                    </Button>
                </div>

                {riotAccounts.length === 0 ? (
                    <Paragraph size="xs" className="cpp-hint">
                        Henüz bulut Riot hesabı eklenmedi (sadece Riot Client açıkken yerel <code>lockfile</code> kullanılır).
                    </Paragraph>
                ) : (
                    <div className="cpp-watchlist">
                        {riotAccounts.map(acc => (
                            <div key={acc.id} className="cpp-watch-item">
                                <div>
                                    <div className="cpp-watch-name">{acc.label}</div>
                                    <div className="cpp-watch-tags">
                                        {acc.region ? `Bölge: ${acc.region}` : "Bulut XMPP"}
                                    </div>
                                </div>
                                <div className="cpp-watch-actions">
                                    <span className={`cpp-status-pill ${acc.needsReauth ? "cpp-status-warn" : "cpp-status-ok"}`}>
                                        {acc.needsReauth ? "Yeniden Giriş Gerekli" : "Hazır"}
                                    </span>
                                    {acc.needsReauth && (
                                        <Button size="small" variant="secondary" disabled={busy} onClick={() => void handleRiotAddAccount()}>
                                            Yenile
                                        </Button>
                                    )}
                                    <Button size="small" variant="dangerPrimary" disabled={busy} onClick={() => void handleRiotRemoveAccount(acc.id)}>
                                        Kaldır
                                    </Button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                <Paragraph size="xs" className="cpp-hint">
                    <strong>Epic Games (Deneysel):</strong> Resmi açık presence API&apos;si bulunmadığı için şu an desteklenmemektedir; diğer 3 platformu etkilemez.
                </Paragraph>
            </div>

            <div className="cpp-card">
                <div className="cpp-card-header">
                    <div>
                        <Heading tag="h5">Takip Listesi ({entries.length})</Heading>
                        <Paragraph size="xs">
                            Arkadaş eklemek için Discord&apos;da kullanıcının üzerine sağ tıklayıp <strong>&quot;Cross-Platform Hesap Bağla / Düzenle&quot;</strong> seçeneğini kullanın.
                        </Paragraph>
                    </div>
                    <Button size="small" variant="primary" disabled={busy} onClick={() => void handleTestRefresh()}>
                        Platformları Yenile
                    </Button>
                </div>

                {entries.length === 0 ? (
                    <Paragraph size="sm" className="cpp-hint">
                        Henüz takip listesine eklenmiş arkadaş yok.
                    </Paragraph>
                ) : (
                    <div className="cpp-watchlist">
                        {entries.map(([userId, acc]) => {
                            const user = UserStore.getUser(userId);
                            const name = user?.globalName || user?.username || userId;
                            const tags: string[] = [];
                            if (acc.steamId64) tags.push("Steam");
                            if (acc.xboxQuery) tags.push("Xbox");
                            if (acc.riotId) tags.push("Riot");
                            if (acc.epicId) tags.push("Epic (Deneysel)");

                            return (
                                <div key={userId} className="cpp-watch-item">
                                    <div>
                                        <div className="cpp-watch-name">{name}</div>
                                        <div className="cpp-watch-tags">{tags.join(" • ")}</div>
                                    </div>
                                    <div className="cpp-watch-actions">
                                        <Button
                                            size="small"
                                            variant="secondary"
                                            onClick={() => openLinkAccountModal(userId, name, acc, handleSaveAccount, handleRemoveAccount)}
                                        >
                                            Düzenle
                                        </Button>
                                        <Button
                                            size="small"
                                            variant="dangerPrimary"
                                            onClick={() => handleRemoveAccount(userId)}
                                        >
                                            Sil
                                        </Button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
