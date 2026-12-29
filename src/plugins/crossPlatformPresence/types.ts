/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

export type PlatformType = "steam" | "xbox" | "riot" | "epic";

export interface LinkedAccounts {
    steamId64?: string;
    xboxQuery?: string;
    riotId?: string;
    epicId?: string;
}

export type WatchlistMap = Record<string, LinkedAccounts>;

export interface PlatformPresence {
    platform: PlatformType;
    online: boolean;
    game?: string;
    statusText?: string;
    updatedAt: number;
}

export interface WatchlistQueryEntry {
    discordUserId: string;
    accounts: LinkedAccounts;
}

export interface XboxAuthStatus {
    connected: boolean;
    gamertag?: string;
    xuid?: string;
    needsReauth: boolean;
    safeStorageAvailable: boolean;
    error?: string;
}

export interface RiotAccountStatus {
    id: string;
    label: string;
    region?: string;
    needsReauth: boolean;
}

export interface RiotAuthActionResult {
    accounts: RiotAccountStatus[];
    safeStorageAvailable: boolean;
    addedLabel?: string;
    error?: string;
}

export interface RiotAllOnlineFriend {
    riotId: string;
    game?: string;
    statusText: string;
    source: string;
    show?: string;
}

export interface RiotAllOnlineResult {
    ok: boolean;
    friends: RiotAllOnlineFriend[];
    warnings: string[];
}

export interface NativeFetchRequest {
    steamApiKey: string;
    xboxClientId: string;
    entries: WatchlistQueryEntry[];
}

export interface NativeFetchResponse {
    ok: boolean;
    presences: Record<string, PlatformPresence[]>;
    warnings: string[];
    xboxAuthStatus?: XboxAuthStatus;
    riotAccounts?: RiotAccountStatus[];
}
