/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { PluginNative } from "@utils/types";

import type { LinkedAccounts, NativeFetchRequest, NativeFetchResponse, PlatformPresence, WatchlistMap } from "../types";

const COOLDOWN_MS = 30_000;

type PresenceListener = () => void;
const listeners = new Set<PresenceListener>();

let cachedPresences: Record<string, PlatformPresence[]> = {};
let lastFetchTimestamp = 0;
let isFetching = false;

export function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    const helpers = (VencordNative?.pluginHelpers as Record<string, unknown> | undefined);
    const mod = helpers?.CrossPlatformPresence as PluginNative<typeof import("../native")> | undefined;
    return mod?.fetchCrossPlatformPresences ? mod : null;
}

export function subscribePresences(listener: PresenceListener): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function notifyListeners(): void {
    for (const listener of listeners) {
        try {
            listener();
        } catch {
            // Ignore listener errors
        }
    }
}

export function parseWatchlist(rawJson: string): WatchlistMap {
    if (!rawJson) return {};
    try {
        const parsed: unknown = JSON.parse(rawJson);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as WatchlistMap;
        }
    } catch {
        // Fallback to empty map on malformed JSON
    }
    return {};
}

export function serializeWatchlist(map: WatchlistMap): string {
    return JSON.stringify(map);
}

export function hasAnyLinkedAccount(accounts?: LinkedAccounts): boolean {
    if (!accounts) return false;
    return Boolean(
        accounts.steamId64?.trim()
        || accounts.xboxQuery?.trim()
        || accounts.riotId?.trim()
        || accounts.epicId?.trim()
    );
}

export function getPresencesForUser(userId: string): PlatformPresence[] {
    return cachedPresences[userId] ?? [];
}

export function getAllCachedPresences(): Record<string, PlatformPresence[]> {
    return cachedPresences;
}

export function clearPresenceCache(): void {
    cachedPresences = {};
    lastFetchTimestamp = 0;
    isFetching = false;
    listeners.clear();
}

export function isFetchInProgress(): boolean {
    return isFetching;
}

export async function refreshCrossPlatformPresences(
    steamApiKey: string,
    xboxClientId: string,
    watchlist: WatchlistMap,
    force = false
): Promise<{ ok: boolean; skipped?: boolean; warnings: string[]; }> {
    const now = Date.now();
    if (isFetching) return { ok: true, skipped: true, warnings: [] };
    if (!force && lastFetchTimestamp > 0 && now - lastFetchTimestamp < COOLDOWN_MS) {
        return { ok: true, skipped: true, warnings: [] };
    }

    const entries = Object.entries(watchlist)
        .filter(([, acc]) => hasAnyLinkedAccount(acc))
        .map(([discordUserId, accounts]) => ({ discordUserId, accounts }));

    if (!entries.length) {
        cachedPresences = {};
        notifyListeners();
        return { ok: true, warnings: [] };
    }

    const native = getNativeHelper();
    if (!native) {
        return {
            ok: false,
            warnings: ["Native modül yüklenmedi (Discord'u tamamen kapatıp açın)."]
        };
    }

    isFetching = true;
    try {
        const payload: NativeFetchRequest = {
            steamApiKey,
            xboxClientId,
            entries
        };
        const res: NativeFetchResponse = await native.fetchCrossPlatformPresences(payload);
        if (res.ok) {
            cachedPresences = res.presences ?? {};
            lastFetchTimestamp = Date.now();
            notifyListeners();
        }
        return { ok: res.ok, warnings: res.warnings ?? [] };
    } catch (err) {
        return {
            ok: false,
            warnings: [err instanceof Error ? err.message : "Sorgu sırasında hata oluştu."]
        };
    } finally {
        isFetching = false;
    }
}
