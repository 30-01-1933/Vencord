/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { PresenceStore, showToast, UserStore } from "@webpack/common";

import type { PlatformPresence, PlatformType } from "../types";
import {
    getAllCachedPresences,
    isFetchInProgress,
    parseWatchlist,
    refreshCrossPlatformPresences,
    subscribePresences
} from "./presenceManager";

const REFRESH_BTN_ID = "cpp-friends-refresh-btn";
const SECTION_ID = "cpp-friends-cross-section";

interface PluginSettingsShape {
    steamApiKey?: string;
    xboxClientId?: string;
    watchlistJson?: string;
}

function getSettings(): PluginSettingsShape {
    const allPlugins = Settings.plugins as Record<string, unknown>;
    return (allPlugins.CrossPlatformPresence as PluginSettingsShape | undefined) ?? {};
}

function createPlatformSvg(platform: PlatformType): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "14");
    svg.setAttribute("height", "14");
    svg.setAttribute("fill", "currentColor");
    svg.classList.add("cpp-platform-icon", `cpp-icon-${platform}`);

    const path = document.createElementNS(ns, "path");
    if (platform === "steam") {
        path.setAttribute("d", "M12 2a10 10 0 0 0-9.95 9.05l5.35 2.21a2.84 2.84 0 0 1 1.6-.49l2.4-3.48V9.24a3.77 3.77 0 1 1 3.77 3.77h-.09l-3.42 2.44a2.85 2.85 0 0 1-5.67.57L2.24 14.4A10 10 0 1 0 12 2z");
    } else if (platform === "xbox") {
        path.setAttribute("d", "M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm4.8 4.4c1.2 1.2 2 2.8 2.2 4.6-1.4-2.1-3.4-3.9-5.3-5.2a8 8 0 0 1 3.1.6zm-9.6 0a8 8 0 0 1 3.1-.6c-1.9 1.3-3.9 3.1-5.3 5.2.2-1.8 1-3.4 2.2-4.6zM12 9.4c2.4 1.8 4.7 4.4 5.4 7.3a8.1 8.1 0 0 1-10.8 0C7.3 13.8 9.6 11.2 12 9.4z");
    } else if (platform === "riot") {
        path.setAttribute("d", "M12.5 2 3 6.5l1.8 9.2 3.1.4-.6-5.7 1.3-.6 1.2 6.5 2.9.4-.4-7.4 1.3-.6 1 8.2 3 .4L21 8.2 12.5 2zM8 18.6l.6 2.1L17.4 22l-.5-2.6L8 18.6z");
    } else {
        path.setAttribute("d", "M4 3h16v13l-8 5-8-5V3z");
    }
    svg.appendChild(path);
    return svg;
}

function getFriendsColumn(): HTMLElement | null {
    return document.querySelector<HTMLElement>('div[class*="peopleColumn"]');
}

function getFriendsTabBar(): HTMLElement | null {
    const col = getFriendsColumn();
    if (!col) return null;
    const container = col.closest('main, div[class*="container"]') ?? document;
    return container.querySelector<HTMLElement>('div[role="tablist"][aria-label*="Arkadaşlar"], div[role="tablist"][aria-label*="Friends"]');
}

function isOnlineTabSelected(): boolean {
    const tabBar = getFriendsTabBar();
    if (!tabBar) return true;
    const selected = tabBar.querySelector('[role="tab"][aria-selected="true"]');
    const label = selected?.textContent?.trim().toLowerCase() ?? "";
    return label.includes("çevrim içi") || label.includes("çevrimiçi") || label.includes("online") || label === "";
}

function getDiscordUserStatus(userId: string): string {
    try {
        return PresenceStore.getStatus(userId) ?? "offline";
    } catch {
        return "offline";
    }
}

async function triggerRefresh(force: boolean): Promise<void> {
    const store = getSettings();
    const watchlist = parseWatchlist(store.watchlistJson ?? "{}");
    const res = await refreshCrossPlatformPresences(
        store.steamApiKey ?? "",
        store.xboxClientId ?? "",
        watchlist,
        force
    );

    if (force) {
        if (!res.ok) {
            showToast({ text: res.warnings[0] ?? "Yenileme başarısız.", variant: "critical" });
        } else if (res.warnings.length > 0) {
            showToast({ text: `Güncellendi (${res.warnings.join(" | ")})`, variant: "default" });
        } else {
            showToast({ text: "Platform durumları yenilendi.", variant: "success" });
        }
    }
    renderCrossPlatformSection();
}

function ensureRefreshButton(): void {
    const tabBar = getFriendsTabBar();
    if (!tabBar || document.getElementById(REFRESH_BTN_ID)) return;

    const btn = document.createElement("button");
    btn.id = REFRESH_BTN_ID;
    btn.type = "button";
    btn.className = "cpp-refresh-btn";
    btn.textContent = isFetchInProgress() ? "Yenileniyor..." : "Platformları Yenile";
    btn.title = "Watchlist'teki Steam, Xbox ve Riot durumlarını şimdi kontrol et";
    btn.addEventListener("click", e => {
        e.stopPropagation();
        btn.disabled = true;
        btn.textContent = "Yenileniyor...";
        void triggerRefresh(true).finally(() => {
            btn.disabled = false;
            btn.textContent = "Platformları Yenile";
        });
    });

    tabBar.parentElement?.appendChild(btn);
}

function renderCrossPlatformSection(): void {
    const peopleCol = getFriendsColumn();
    const existing = document.getElementById(SECTION_ID);

    if (!peopleCol || !isOnlineTabSelected()) {
        existing?.remove();
        return;
    }

    const cached = getAllCachedPresences();
    const rows: Array<{ userId: string; presences: PlatformPresence[]; }> = [];

    for (const [userId, presences] of Object.entries(cached)) {
        const active = presences.filter(p => p.online);
        if (!active.length) continue;

        rows.push({ userId, presences: active });
    }

    if (rows.length === 0) {
        existing?.remove();
        return;
    }

    const section = existing ?? document.createElement("div");
    section.id = SECTION_ID;
    section.className = "cpp-friends-section";
    section.replaceChildren();

    const header = document.createElement("div");
    header.className = "cpp-section-title";
    header.textContent = `CROSS-PLATFORM AKTİF — ${rows.length}`;
    section.appendChild(header);

    for (const { userId, presences } of rows) {
        const user = UserStore.getUser(userId);
        const displayName = user?.globalName || user?.username || userId;
        const avatarUrl = user?.getAvatarURL?.(undefined, 64, false);

        const row = document.createElement("div");
        row.className = "cpp-friend-row";

        const avatarWrap = document.createElement("div");
        avatarWrap.className = "cpp-avatar-wrap";

        if (avatarUrl) {
            const img = document.createElement("img");
            img.src = avatarUrl;
            img.alt = displayName;
            img.className = "cpp-avatar";
            avatarWrap.appendChild(img);
        } else {
            const fallback = document.createElement("div");
            fallback.className = "cpp-avatar cpp-avatar-fallback";
            fallback.textContent = displayName.slice(0, 1).toUpperCase();
            avatarWrap.appendChild(fallback);
        }

        const isOffline = getDiscordUserStatus(userId) === "offline" || getDiscordUserStatus(userId) === "invisible";
        if (isOffline) {
            const offlineDot = document.createElement("span");
            offlineDot.className = "cpp-offline-dot";
            offlineDot.title = "Discord'da çevrimdışı";
            avatarWrap.appendChild(offlineDot);
        }

        const info = document.createElement("div");
        info.className = "cpp-friend-info";

        const nameEl = document.createElement("div");
        nameEl.className = "cpp-friend-name";
        nameEl.textContent = displayName;

        const badgesWrap = document.createElement("div");
        badgesWrap.className = "cpp-platform-list";

        for (const p of presences) {
            const badge = document.createElement("span");
            badge.className = `cpp-platform-badge cpp-badge-${p.platform}`;
            badge.appendChild(createPlatformSvg(p.platform));

            const txt = document.createElement("span");
            txt.textContent = p.game || p.statusText || "Çevrimiçi";
            badge.appendChild(txt);
            badgesWrap.appendChild(badge);
        }

        info.appendChild(nameEl);
        info.appendChild(badgesWrap);

        row.appendChild(avatarWrap);
        row.appendChild(info);
        section.appendChild(row);
    }

    if (!existing) {
        peopleCol.prepend(section);
    }
}

let observer: MutationObserver | null = null;
let rafId: number | null = null;
let wasFriendsOpen = false;
let unsubscribePresence: (() => void) | null = null;

function handleDomCheck(): void {
    const friendsOpen = Boolean(getFriendsColumn());
    if (friendsOpen) {
        ensureRefreshButton();
        renderCrossPlatformSection();
        if (!wasFriendsOpen) {
            wasFriendsOpen = true;
            // Fetch only when opening Friends view (with 30s cooldown, zero polling)
            void triggerRefresh(false);
        }
    } else {
        wasFriendsOpen = false;
    }
}

function scheduleCheck(): void {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
        rafId = null;
        handleDomCheck();
    });
}

export function startFriendsInjector(): void {
    stopFriendsInjector();
    unsubscribePresence = subscribePresences(() => renderCrossPlatformSection());
    handleDomCheck();

    observer = new MutationObserver(() => {
        scheduleCheck();
    });
    observer.observe(document.body, { childList: true, subtree: true });
}

export function stopFriendsInjector(): void {
    if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
    }
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    if (unsubscribePresence) {
        unsubscribePresence();
        unsubscribePresence = null;
    }
    wasFriendsOpen = false;
    document.getElementById(REFRESH_BTN_ID)?.remove();
    document.getElementById(SECTION_ID)?.remove();
}
