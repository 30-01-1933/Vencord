/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { NavContextMenuPatchCallback } from "@api/ContextMenu";
import { Logger } from "@utils/Logger";
import definePlugin from "@utils/types";
import { Menu } from "@webpack/common";

import { openLinkAccountModal } from "./components/LinkAccountModal";
import { settings } from "./settings";
import managedStyle from "./styles.css?managed";
import type { LinkedAccounts, WatchlistMap } from "./types";
import { startFriendsInjector, stopFriendsInjector } from "./utils/friendsInjector";
import { startRiotSidebarInjector, stopRiotSidebarInjector } from "./utils/riotSidebarInjector";
import {
    clearPresenceCache,
    hasAnyLinkedAccount,
    parseWatchlist,
    refreshCrossPlatformPresences,
    serializeWatchlist
} from "./utils/presenceManager";

const logger = new Logger("CrossPlatformPresence");

interface UserContextMenuProps {
    user?: {
        id?: string;
        username?: string;
        globalName?: string | null;
    };
}

function saveWatchlistEntry(userId: string, accounts: LinkedAccounts): void {
    const current = parseWatchlist(settings.store.watchlistJson ?? "{}");
    const next: WatchlistMap = { ...current };
    if (hasAnyLinkedAccount(accounts)) {
        next[userId] = accounts;
    } else {
        delete next[userId];
    }
    settings.store.watchlistJson = serializeWatchlist(next);
    void refreshCrossPlatformPresences(
        settings.store.steamApiKey ?? "",
        settings.store.xboxClientId ?? "",
        next,
        true
    );
}

function removeWatchlistEntry(userId: string): void {
    const current = parseWatchlist(settings.store.watchlistJson ?? "{}");
    const next: WatchlistMap = { ...current };
    delete next[userId];
    settings.store.watchlistJson = serializeWatchlist(next);
    void refreshCrossPlatformPresences(
        settings.store.steamApiKey ?? "",
        settings.store.xboxClientId ?? "",
        next,
        true
    );
}

const userContextPatch: NavContextMenuPatchCallback = (children, props: UserContextMenuProps) => {
    const userId = props?.user?.id;
    if (!userId) return;

    const displayName = props.user?.globalName || props.user?.username || userId;
    const watchlist = parseWatchlist(settings.store.watchlistJson ?? "{}");
    const existing = watchlist[userId] ?? {};

    children.push(
        <Menu.MenuSeparator key="cpp-user-sep" />,
        <Menu.MenuItem
            id="cpp-link-account"
            key="cpp-link-account"
            label="Cross-Platform Hesap Bağla / Düzenle"
            action={() => {
                openLinkAccountModal(userId, displayName, existing, saveWatchlistEntry, removeWatchlistEntry);
            }}
        />
    );
};

export default definePlugin({
    name: "CrossPlatformPresence",
    description: "Discord'da çevrimdışı olan takip listesindeki arkadaşlarınızın Steam, Xbox ve Riot Games durumlarını Arkadaşlar ekranında gösterir.",
    authors: [{ name: "T", id: 848552637392879636n }],
    tags: ["Utility", "Friends"],
    settings,
    managedStyle,

    start() {
        startFriendsInjector();
        startRiotSidebarInjector();
        logger.info("CrossPlatformPresence başlatıldı.");
    },

    stop() {
        stopFriendsInjector();
        stopRiotSidebarInjector();
        clearPresenceCache();
        logger.info("CrossPlatformPresence durduruldu ve önbellek temizlendi.");
    },

    contextMenus: {
        "user-context": userContextPatch
    }
});
