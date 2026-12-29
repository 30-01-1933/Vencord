/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { app, BrowserWindow, IpcMainInvokeEvent, safeStorage } from "electron";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import https from "https";
import { join } from "path";

import {
    addRiotAccountLogin,
    fetchAllRiotCloudOnlineFriends,
    fetchRiotCloudPresences,
    getRiotAccountsStatus as getRiotAccountsStatusImpl,
    removeRiotAccount as removeRiotAccountImpl
} from "./riotCloud";
import type {
    NativeFetchRequest,
    NativeFetchResponse,
    PlatformPresence,
    RiotAccountStatus,
    RiotAllOnlineFriend,
    RiotAllOnlineResult,
    RiotAuthActionResult,
    XboxAuthStatus
} from "./types";

const DEFAULT_XBOX_CLIENT_ID = "00000000402b5328";
const XBOX_REDIRECT_URI = "https://login.live.com/oauth20_desktop.srf";
const XBOX_SCOPE = "XboxLive.signin XboxLive.offline_access";

interface StoredXboxCredentials {
    refreshToken: string;
    clientId: string;
    gamertag?: string;
    xuid?: string;
}

interface CachedMicrosoftToken {
    accessToken: string;
    expiresAt: number;
}

interface CachedXblToken {
    authHeader: string;
    expiresAt: number;
    gamertag?: string;
    xuid?: string;
}

interface MicrosoftTokenResponse {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error?: string;
    error_description?: string;
}

interface XboxAuthResponse {
    Token?: string;
    NotAfter?: string;
    DisplayClaims?: {
        xui?: Array<{
            uhs?: string;
            gtg?: string;
            xid?: string;
        }>;
    };
}

interface PeopleHubPerson {
    xuid?: string;
    gamertag?: string;
    modernGamertag?: string;
    uniqueModernGamertag?: string;
    displayName?: string;
    presenceState?: string;
    presenceText?: string;
    presenceDetails?: Array<{
        IsPrimary?: boolean;
        State?: string;
        TitleName?: string;
        PresenceText?: string;
        Device?: string;
    }>;
    presenceDevices?: Array<{
        type?: string;
        titles?: Array<{
            name?: string;
            placement?: string;
            state?: string;
        }>;
    }>;
}

interface PeopleHubResponse {
    people?: PeopleHubPerson[];
}

interface SteamPlayerSummary {
    steamid?: string;
    personastate?: number;
    gameextrainfo?: string;
}

interface SteamSummaryResponse {
    response?: {
        players?: SteamPlayerSummary[];
    };
}

interface SteamVanityResponse {
    response?: {
        success?: number;
        steamid?: string;
    };
}

interface RiotPresenceEntry {
    game_name?: string;
    game_tag?: string;
    product?: string;
    state?: string;
    private?: string;
}

interface RiotPresencesResponse {
    presences?: RiotPresenceEntry[];
}

let cachedMsToken: CachedMicrosoftToken | null = null;
let cachedXblToken: CachedXblToken | null = null;
let xboxNeedsReauth = false;

function getAuthFilePath(): string {
    return join(app.getPath("userData"), "cpp-xbox-auth.bin");
}

function loadStoredCredentials(): StoredXboxCredentials | null {
    const filePath = getAuthFilePath();
    if (!existsSync(filePath)) return null;
    if (!safeStorage.isEncryptionAvailable()) return null;

    try {
        const encrypted = readFileSync(filePath);
        const decrypted = safeStorage.decryptString(encrypted);
        const parsed = JSON.parse(decrypted) as StoredXboxCredentials;
        if (parsed?.refreshToken) return parsed;
    } catch {
        // Corrupt or undecryptable token file
    }
    return null;
}

function saveStoredCredentials(creds: StoredXboxCredentials): boolean {
    if (!safeStorage.isEncryptionAvailable()) return false;
    try {
        const encrypted = safeStorage.encryptString(JSON.stringify(creds));
        writeFileSync(getAuthFilePath(), encrypted);
        return true;
    } catch {
        return false;
    }
}

function clearStoredCredentials(): void {
    cachedMsToken = null;
    cachedXblToken = null;
    xboxNeedsReauth = false;
    const filePath = getAuthFilePath();
    if (existsSync(filePath)) {
        try {
            unlinkSync(filePath);
        } catch {
            // Ignore cleanup errors
        }
    }
}

function httpsRequestJson<T>(
    url: string,
    options: {
        method?: "GET" | "POST";
        headers?: Record<string, string>;
        body?: string;
        allowSelfSignedLocal?: boolean;
    } = {}
): Promise<T> {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const isLocal = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
        const bodyBuf = options.body ? Buffer.from(options.body, "utf8") : undefined;

        const headers: Record<string, string> = {
            ...(options.headers ?? {}),
            ...(bodyBuf ? { "Content-Length": String(bodyBuf.length) } : {})
        };

        const req = https.request(
            {
                hostname: parsed.hostname,
                port: parsed.port || 443,
                path: `${parsed.pathname}${parsed.search}`,
                method: options.method ?? "GET",
                headers,
                rejectUnauthorized: options.allowSelfSignedLocal && isLocal ? false : true,
                timeout: 10000
            },
            res => {
                const chunks: Buffer[] = [];
                res.on("data", (chunk: Buffer) => chunks.push(chunk));
                res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    if ((res.statusCode ?? 500) >= 400) {
                        reject(new Error(`HTTP ${res.statusCode}`));
                        return;
                    }
                    try {
                        resolve(JSON.parse(text) as T);
                    } catch {
                        reject(new Error("Invalid JSON response"));
                    }
                });
            }
        );

        req.on("timeout", () => {
            req.destroy(new Error("Request timeout"));
        });
        req.on("error", reject);
        if (bodyBuf) req.write(bodyBuf);
        req.end();
    });
}

async function exchangeOAuthToken(params: Record<string, string>): Promise<MicrosoftTokenResponse> {
    const body = new URLSearchParams(params).toString();
    return httpsRequestJson<MicrosoftTokenResponse>("https://login.live.com/oauth20_token.srf", {
        method: "POST",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json"
        },
        body
    });
}

async function authenticateXblAndXsts(accessToken: string): Promise<CachedXblToken> {
    const userAuth = await httpsRequestJson<XboxAuthResponse>("https://user.auth.xboxlive.com/user/authenticate", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json"
        },
        body: JSON.stringify({
            Properties: {
                AuthMethod: "RPS",
                SiteName: "user.auth.xboxlive.com",
                RpsTicket: `d=${accessToken}`
            },
            RelyingParty: "http://auth.xboxlive.com",
            TokenType: "JWT"
        })
    });

    const xblToken = userAuth.Token;
    const xblUhs = userAuth.DisplayClaims?.xui?.[0]?.uhs;
    if (!xblToken || !xblUhs) {
        throw new Error("XBL token alınamadı");
    }

    const xstsAuth = await httpsRequestJson<XboxAuthResponse>("https://xsts.auth.xboxlive.com/xsts/authorize", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Accept: "application/json"
        },
        body: JSON.stringify({
            Properties: {
                SandboxId: "RETAIL",
                UserTokens: [xblToken]
            },
            RelyingParty: "http://xboxlive.com",
            TokenType: "JWT"
        })
    });

    const xstsToken = xstsAuth.Token;
    const xui = xstsAuth.DisplayClaims?.xui?.[0];
    const uhs = xui?.uhs ?? xblUhs;
    if (!xstsToken || !uhs) {
        throw new Error("XSTS token alınamadı");
    }

    const parsedExpiry = xstsAuth.NotAfter ? Date.parse(xstsAuth.NotAfter) : Date.now() + 3600_000;
    const expiresAt = Number.isFinite(parsedExpiry) ? parsedExpiry - 60_000 : Date.now() + 3540_000;

    return {
        authHeader: `XBL3.0 x=${uhs};${xstsToken}`,
        expiresAt,
        gamertag: xui?.gtg,
        xuid: xui?.xid
    };
}

async function ensureXblAuth(customClientId?: string): Promise<CachedXblToken | null> {
    if (cachedXblToken && Date.now() < cachedXblToken.expiresAt) {
        return cachedXblToken;
    }

    const stored = loadStoredCredentials();
    if (!stored && !cachedMsToken) {
        return null;
    }

    try {
        let accessToken = cachedMsToken && Date.now() < cachedMsToken.expiresAt
            ? cachedMsToken.accessToken
            : null;

        if (!accessToken && stored?.refreshToken) {
            const clientId = customClientId?.trim() || stored.clientId || DEFAULT_XBOX_CLIENT_ID;
            const tokenRes = await exchangeOAuthToken({
                client_id: clientId,
                grant_type: "refresh_token",
                refresh_token: stored.refreshToken,
                redirect_uri: XBOX_REDIRECT_URI,
                scope: XBOX_SCOPE
            });

            if (!tokenRes.access_token) {
                throw new Error(tokenRes.error_description || tokenRes.error || "Token yenilenemedi");
            }

            accessToken = tokenRes.access_token;
            cachedMsToken = {
                accessToken,
                expiresAt: Date.now() + Math.max(60, (tokenRes.expires_in ?? 3600) - 60) * 1000
            };

            if (tokenRes.refresh_token && tokenRes.refresh_token !== stored.refreshToken) {
                saveStoredCredentials({
                    ...stored,
                    refreshToken: tokenRes.refresh_token,
                    clientId
                });
            }
        }

        if (!accessToken) {
            xboxNeedsReauth = true;
            return null;
        }

        const xbl = await authenticateXblAndXsts(accessToken);
        cachedXblToken = xbl;
        xboxNeedsReauth = false;

        if (stored && (xbl.gamertag !== stored.gamertag || xbl.xuid !== stored.xuid)) {
            saveStoredCredentials({
                ...stored,
                gamertag: xbl.gamertag ?? stored.gamertag,
                xuid: xbl.xuid ?? stored.xuid
            });
        }

        return xbl;
    } catch {
        cachedMsToken = null;
        cachedXblToken = null;
        xboxNeedsReauth = true;
        return null;
    }
}

export async function getXboxAuthStatus(): Promise<XboxAuthStatus> {
    const safeAvailable = safeStorage.isEncryptionAvailable();
    const stored = loadStoredCredentials();
    if (!stored) {
        return {
            connected: false,
            needsReauth: false,
            safeStorageAvailable: safeAvailable
        };
    }

    return {
        connected: !xboxNeedsReauth,
        gamertag: cachedXblToken?.gamertag ?? stored.gamertag,
        xuid: cachedXblToken?.xuid ?? stored.xuid,
        needsReauth: xboxNeedsReauth,
        safeStorageAvailable: safeAvailable
    };
}

export async function startXboxOAuthLogin(
    _e: IpcMainInvokeEvent,
    customClientId?: string
): Promise<XboxAuthStatus> {
    if (!safeStorage.isEncryptionAvailable()) {
        return {
            connected: false,
            needsReauth: false,
            safeStorageAvailable: false,
            error: "Electron safeStorage şifreleme kullanılamıyor; token güvenli olarak saklanamıyor."
        };
    }

    const clientId = customClientId?.trim() || DEFAULT_XBOX_CLIENT_ID;
    const authUrl = `https://login.live.com/oauth20_authorize.srf?client_id=${encodeURIComponent(clientId)}&response_type=code&prompt=select_account&scope=${encodeURIComponent(XBOX_SCOPE)}&redirect_uri=${encodeURIComponent(XBOX_REDIRECT_URI)}`;

    const oauthResult = await new Promise<{ code: string | null; error?: string; }>((resolve) => {
        let settled = false;
        const finish = (result: { code: string | null; error?: string; }) => {
            if (settled) return;
            settled = true;
            resolve(result);
        };

        const win = new BrowserWindow({
            width: 520,
            height: 700,
            autoHideMenuBar: true,
            title: "Xbox Live — Microsoft Girişi",
            backgroundColor: "#ffffff",
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true,
                partition: "cpp-xbox-oauth"
            }
        });

        const cleanUa = win.webContents.getUserAgent()
            .replace(/\s*discord\/[^\s]+/gi, "")
            .replace(/\s*Electron\/[^\s]+/gi, "");
        win.webContents.setUserAgent(cleanUa);

        const handleUrl = (url: string, event?: Electron.Event) => {
            if (!url.startsWith(XBOX_REDIRECT_URI)) return false;
            event?.preventDefault();
            try {
                const parsed = new URL(url);
                const authCode = parsed.searchParams.get("code");
                const error = parsed.searchParams.get("error");
                const errorDesc = parsed.searchParams.get("error_description");
                if (authCode) {
                    finish({ code: authCode });
                } else if (error) {
                    finish({ code: null, error: errorDesc || error });
                } else {
                    finish({ code: null, error: "Microsoft yönlendirmesinden yetkilendirme kodu alınamadı." });
                }
            } catch {
                finish({ code: null, error: "Microsoft yönlendirme URL'si çözümlenemedi." });
            }
            if (!win.isDestroyed()) win.close();
            return true;
        };

        win.webContents.setWindowOpenHandler(({ url }) => {
            if (!handleUrl(url)) {
                void win.loadURL(url).catch(() => {});
            }
            return { action: "deny" };
        });

        win.webContents.on("will-navigate", (event, url) => {
            handleUrl(url, event);
        });
        win.webContents.on("will-redirect", (event, url) => {
            handleUrl(url, event);
        });
        win.webContents.on("did-navigate", (_event, url) => {
            handleUrl(url);
        });
        win.webContents.on("did-navigate-in-page", (_event, url) => {
            handleUrl(url);
        });
        win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
            if (!isMainFrame || errorCode === -3) return; // -3 = ERR_ABORTED (normal during redirect)
            if (validatedURL.startsWith(XBOX_REDIRECT_URI)) return;
            finish({ code: null, error: `Giriş sayfası yüklenemedi (${errorCode}): ${errorDescription}` });
            if (!win.isDestroyed()) win.close();
        });
        win.on("closed", () => finish({ code: null }));

        void win.loadURL(authUrl).catch((err: unknown) => {
            const msg = err instanceof Error ? err.message : "Bilinmeyen yükleme hatası";
            finish({ code: null, error: `Giriş penceresi açılamadı: ${msg}` });
            if (!win.isDestroyed()) win.close();
        });
    });

    const { code } = oauthResult;
    if (!code) {
        return {
            connected: false,
            needsReauth: false,
            safeStorageAvailable: true,
            error: oauthResult.error || "Microsoft girişi iptal edildi veya kod alınamadı."
        };
    }

    try {
        const tokenRes = await exchangeOAuthToken({
            client_id: clientId,
            grant_type: "authorization_code",
            code,
            redirect_uri: XBOX_REDIRECT_URI,
            scope: XBOX_SCOPE
        });

        if (!tokenRes.access_token || !tokenRes.refresh_token) {
            return {
                connected: false,
                needsReauth: false,
                safeStorageAvailable: true,
                error: tokenRes.error_description || tokenRes.error || "OAuth token alınamadı."
            };
        }

        cachedMsToken = {
            accessToken: tokenRes.access_token,
            expiresAt: Date.now() + Math.max(60, (tokenRes.expires_in ?? 3600) - 60) * 1000
        };

        const xbl = await authenticateXblAndXsts(tokenRes.access_token);
        cachedXblToken = xbl;
        xboxNeedsReauth = false;

        const saved = saveStoredCredentials({
            refreshToken: tokenRes.refresh_token,
            clientId,
            gamertag: xbl.gamertag,
            xuid: xbl.xuid
        });

        if (!saved) {
            return {
                connected: false,
                needsReauth: false,
                safeStorageAvailable: false,
                error: "Token güvenli olarak kaydedilemedi."
            };
        }

        return {
            connected: true,
            gamertag: xbl.gamertag,
            xuid: xbl.xuid,
            needsReauth: false,
            safeStorageAvailable: true
        };
    } catch (err) {
        cachedMsToken = null;
        cachedXblToken = null;
        return {
            connected: false,
            needsReauth: true,
            safeStorageAvailable: true,
            error: err instanceof Error ? err.message : "Xbox bağlantısı kurulamadı."
        };
    }
}

export async function disconnectXboxAccount(): Promise<XboxAuthStatus> {
    clearStoredCredentials();
    return {
        connected: false,
        needsReauth: false,
        safeStorageAvailable: safeStorage.isEncryptionAvailable()
    };
}

function normalizeXboxIdentifier(input?: string): string {
    if (!input) return "";
    return input.trim().replace(/#\d+$/, "").replace(/\s+/g, "").toLowerCase();
}

function compactXboxIdentifier(input?: string): string {
    if (!input) return "";
    return input.trim().replace(/[#\s]+/g, "").toLowerCase();
}

function isXboxPersonOnline(person: PeopleHubPerson): boolean {
    const state = (person.presenceState ?? "").toLowerCase();
    if (state === "online" || state === "active") return true;
    const details = person.presenceDetails ?? [];
    if (details.some(d => (d.State ?? "").toLowerCase() === "active")) return true;
    const text = (person.presenceText ?? "").toLowerCase();
    if (text === "online" || text === "çevrimiçi") return true;
    return false;
}

function extractXboxPresenceLabel(person: PeopleHubPerson): string | undefined {
    const details = person.presenceDetails ?? [];
    const primary = details.find(d => d.IsPrimary && d.State?.toLowerCase() === "active")
        ?? details.find(d => d.State?.toLowerCase() === "active");

    if (primary?.TitleName?.trim()) {
        const device = primary.Device?.trim();
        return device ? `${primary.TitleName.trim()} (${device})` : primary.TitleName.trim();
    }

    const devices = person.presenceDevices ?? [];
    for (const dev of devices) {
        for (const title of dev.titles ?? []) {
            if (title.name?.trim() && title.placement?.toLowerCase() === "full") {
                return dev.type ? `${title.name.trim()} (${dev.type})` : title.name.trim();
            }
        }
    }

    const text = person.presenceText?.trim();
    if (text && text.toLowerCase() !== "online" && text.toLowerCase() !== "offline") {
        return text;
    }

    return undefined;
}

async function fetchXboxPeopleHubPresences(
    customClientId: string,
    entries: NativeFetchRequest["entries"],
    out: Record<string, PlatformPresence[]>,
    warnings: string[]
): Promise<void> {
    const xboxEntries = entries.filter(e => e.accounts.xboxQuery?.trim());
    if (!xboxEntries.length) return;

    const auth = await ensureXblAuth(customClientId);
    if (!auth) {
        if (xboxNeedsReauth) {
            warnings.push("Xbox Live: Oturum yenilenemedi, ayarlardan yeniden giriş yapın.");
        }
        return;
    }

    try {
        const data = await httpsRequestJson<PeopleHubResponse>(
            "https://peoplehub.xboxlive.com/users/me/people/social/decoration/presenceDetail",
            {
                method: "GET",
                headers: {
                    Authorization: auth.authHeader,
                    "x-xbl-contract-version": "5",
                    "Accept-Language": "en-US",
                    Accept: "application/json"
                }
            }
        );

        const people = data.people ?? [];
        const now = Date.now();

        for (const entry of xboxEntries) {
            const rawQuery = (entry.accounts.xboxQuery ?? "").trim().toLowerCase();
            const normQuery = normalizeXboxIdentifier(rawQuery);
            const compactQuery = compactXboxIdentifier(rawQuery);
            if (!rawQuery) continue;

            const match = people.find(p => {
                const candidates = [
                    p.xuid,
                    p.gamertag,
                    p.modernGamertag,
                    p.uniqueModernGamertag,
                    p.displayName
                ].filter((v): v is string => Boolean(v?.trim()));

                return candidates.some(c => {
                    const lower = c.trim().toLowerCase();
                    if (lower === rawQuery) return true;
                    if (compactXboxIdentifier(c) === compactQuery) return true;
                    if (normQuery && normalizeXboxIdentifier(c) === normQuery) return true;
                    return false;
                });
            });

            if (!match) {
                warnings.push(`Xbox Live: "${entry.accounts.xboxQuery}" arkadaş listesinde bulunamadı (${people.length} kişi).`);
                continue;
            }
            if (!isXboxPersonOnline(match)) continue;

            const game = extractXboxPresenceLabel(match);
            const arr = out[entry.discordUserId] ?? [];
            arr.push({
                platform: "xbox",
                online: true,
                game,
                statusText: game || "Çevrimiçi",
                updatedAt: now
            });
            out[entry.discordUserId] = arr;
        }
    } catch (err) {
        const msg = err instanceof Error ? err.message : "Xbox bağlantısı hatası";
        if (msg.includes("401")) {
            cachedXblToken = null;
            xboxNeedsReauth = true;
            warnings.push("Xbox Live: Oturum süresi doldu (401), ayarlardan yeniden giriş yapın.");
        } else {
            warnings.push(`Xbox Live: ${msg}`);
        }
    }
}

function extractSteamIdentifier(input: string): { type: "id64" | "vanity"; value: string; } | null {
    const trimmed = input.trim();
    if (!trimmed) return null;

    if (/^\d{17}$/.test(trimmed)) return { type: "id64", value: trimmed };

    const profileMatch = trimmed.match(/steamcommunity\.com\/profiles\/(\d{17})/i);
    if (profileMatch) return { type: "id64", value: profileMatch[1] };

    const vanityMatch = trimmed.match(/steamcommunity\.com\/id\/([^/?#]+)/i);
    if (vanityMatch) return { type: "vanity", value: vanityMatch[1] };

    return { type: "vanity", value: trimmed };
}

async function resolveSteamId64(apiKey: string, rawInput: string): Promise<string | null> {
    const parsed = extractSteamIdentifier(rawInput);
    if (!parsed) return null;
    if (parsed.type === "id64") return parsed.value;

    try {
        const url = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${encodeURIComponent(apiKey)}&vanityurl=${encodeURIComponent(parsed.value)}`;
        const data = await httpsRequestJson<SteamVanityResponse>(url);
        if (data.response?.success === 1 && data.response.steamid) {
            return data.response.steamid;
        }
    } catch {
        // Silently skip unresolvable vanity URLs
    }
    return null;
}

async function fetchSteamPresences(
    apiKey: string,
    entries: NativeFetchRequest["entries"],
    out: Record<string, PlatformPresence[]>,
    warnings: string[]
): Promise<void> {
    const steamEntries = entries.filter(e => e.accounts.steamId64?.trim());
    if (!steamEntries.length || !apiKey.trim()) return;

    const idToDiscord = new Map<string, string[]>();
    for (const entry of steamEntries) {
        const id64 = await resolveSteamId64(apiKey, entry.accounts.steamId64 ?? "");
        if (!id64) continue;
        const list = idToDiscord.get(id64) ?? [];
        list.push(entry.discordUserId);
        idToDiscord.set(id64, list);
    }

    const steamIds = Array.from(idToDiscord.keys());
    if (!steamIds.length) return;

    try {
        for (let i = 0; i < steamIds.length; i += 100) {
            const batch = steamIds.slice(i, i + 100);
            const url = `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v0002/?key=${encodeURIComponent(apiKey.trim())}&steamids=${encodeURIComponent(batch.join(","))}`;
            const data = await httpsRequestJson<SteamSummaryResponse>(url);
            const players = data.response?.players ?? [];
            const now = Date.now();

            for (const player of players) {
                if (!player.steamid) continue;
                const personaState = player.personastate ?? 0;
                const game = player.gameextrainfo?.trim();
                const online = personaState > 0 || Boolean(game);
                if (!online) continue;

                const discordIds = idToDiscord.get(player.steamid) ?? [];
                for (const dId of discordIds) {
                    const arr = out[dId] ?? [];
                    arr.push({
                        platform: "steam",
                        online: true,
                        game: game || undefined,
                        statusText: game || "Çevrimiçi",
                        updatedAt: now
                    });
                    out[dId] = arr;
                }
            }
        }
    } catch (err) {
        warnings.push(`Steam: ${err instanceof Error ? err.message : "Bağlantı hatası"}`);
    }
}

function formatRiotQueueLabel(queueId?: string): string {
    const q = (queueId ?? "").toLowerCase();
    if (q === "competitive") return "Rekabete Dayalı";
    if (q === "unrated") return "Derecesiz";
    if (q === "spikerush") return "Spike'a Hücum";
    if (q === "swiftplay") return "Tam Gaz";
    if (q === "deathmatch") return "Ölüm Kalım Savaşı";
    if (q === "hurm" || q === "teamdeathmatch") return "Takımlı Ölüm Kalım";
    if (q === "premier") return "Premier";
    if (q === "custom") return "Özel Oyun";
    return queueId ? queueId : "";
}

function decodeRiotValorantDetail(privateBase64?: string | null): string | undefined {
    if (!privateBase64) return undefined;
    try {
        const json = JSON.parse(Buffer.from(privateBase64, "base64").toString("utf8")) as {
            matchPresenceData?: {
                queueId?: string;
                sessionLoopState?: string;
            };
            partyPresenceData?: {
                partyOwnerMatchScoreAllyTeam?: number;
                partyOwnerMatchScoreEnemyTeam?: number;
            };
        };

        const loopState = (json.matchPresenceData?.sessionLoopState ?? "").toUpperCase();
        const queueLabel = formatRiotQueueLabel(json.matchPresenceData?.queueId);
        const ally = json.partyPresenceData?.partyOwnerMatchScoreAllyTeam;
        const enemy = json.partyPresenceData?.partyOwnerMatchScoreEnemyTeam;

        if (loopState === "INGAME") {
            const score = typeof ally === "number" && typeof enemy === "number" ? ` ${ally} - ${enemy}` : "";
            return queueLabel ? `VALORANT • ${queueLabel}${score}` : `VALORANT • Oyunda${score}`;
        }
        if (loopState === "PREGAME") {
            return queueLabel ? `VALORANT • Ajan Seçimi (${queueLabel})` : "VALORANT • Ajan Seçimi";
        }
        if (loopState === "MENUS") {
            return queueLabel ? `VALORANT • Lobide (${queueLabel})` : "VALORANT • Lobide";
        }
    } catch {
        // Ignore malformed private presence payloads
    }
    return undefined;
}

function mapRiotProductName(product?: string): string | undefined {
    const p = (product ?? "").toLowerCase();
    if (p.includes("valorant")) return "VALORANT";
    if (p.includes("league_of_legends") || p === "lol") return "League of Legends";
    if (p.includes("tft") || p.includes("teamfight")) return "Teamfight Tactics";
    if (p.includes("bacon") || p.includes("lor")) return "Legends of Runeterra";
    if (p === "riot_client") return "Riot Client";
    return product ? product.toUpperCase() : undefined;
}

async function fetchRiotLocalPresences(
    entries: NativeFetchRequest["entries"],
    out: Record<string, PlatformPresence[]>
): Promise<void> {
    const riotEntries = entries.filter(e => e.accounts.riotId?.trim());
    if (!riotEntries.length) return;

    const localAppData = process.env["LOCALAPPDATA"];
    if (!localAppData) return;

    const lockfilePath = join(localAppData, "Riot Games", "Riot Client", "Config", "lockfile");
    if (!existsSync(lockfilePath)) return;

    try {
        const content = readFileSync(lockfilePath, "utf8").trim();
        const parts = content.split(":");
        if (parts.length < 5) return;

        const port = parts[2];
        const password = parts[3];
        if (!port || !password) return;

        const authHeader = `Basic ${Buffer.from(`riot:${password}`).toString("base64")}`;
        const presencesData = await httpsRequestJson<RiotPresencesResponse>(
            `https://127.0.0.1:${port}/chat/v4/presences`,
            {
                headers: { Authorization: authHeader },
                allowSelfSignedLocal: true
            }
        ).catch(() => null);

        const now = Date.now();
        const presences = presencesData?.presences ?? [];

        for (const entry of riotEntries) {
            const target = (entry.accounts.riotId ?? "").trim().toLowerCase();
            if (!target) continue;

            const matching = presences.filter(p => `${p.game_name ?? ""}#${p.game_tag ?? ""}`.toLowerCase() === target);
            if (!matching.length) continue;

            const gamePresence = matching.find(p => p.product && p.product.toLowerCase() !== "riot_client") ?? matching[0];
            const state = (gamePresence.state ?? "").toLowerCase();
            const isOnline = state === "chat" || state === "dnd" || state === "away" || state === "online";
            if (!isOnline) continue;

            const richDetail = gamePresence.product?.toLowerCase().includes("valorant")
                ? decodeRiotValorantDetail(gamePresence.private)
                : undefined;
            const game = richDetail ?? mapRiotProductName(gamePresence.product);

            const arr = out[entry.discordUserId] ?? [];
            arr.push({
                platform: "riot",
                online: true,
                game,
                statusText: game || "Çevrimiçi",
                updatedAt: now
            });
            out[entry.discordUserId] = arr;
        }
    } catch {
        // Silently skip when Riot Client is closed or unreachable
    }
}

export async function getRiotAccountsStatus(): Promise<RiotAccountStatus[]> {
    return getRiotAccountsStatusImpl();
}

export async function addRiotAccount(): Promise<RiotAuthActionResult> {
    return addRiotAccountLogin();
}

export async function removeRiotAccount(_e: IpcMainInvokeEvent, accountId: string): Promise<RiotAuthActionResult> {
    return removeRiotAccountImpl(accountId);
}

async function fetchAllRiotLocalOnlineFriends(selfIds: Set<string>): Promise<RiotAllOnlineFriend[]> {
    const localAppData = process.env["LOCALAPPDATA"];
    if (!localAppData) return [];

    const lockfilePath = join(localAppData, "Riot Games", "Riot Client", "Config", "lockfile");
    if (!existsSync(lockfilePath)) return [];

    try {
        const content = readFileSync(lockfilePath, "utf8").trim();
        const parts = content.split(":");
        if (parts.length < 5) return [];

        const port = parts[2];
        const password = parts[3];
        if (!port || !password) return [];

        const authHeader = `Basic ${Buffer.from(`riot:${password}`).toString("base64")}`;
        const [presencesData, sessionData] = await Promise.all([
            httpsRequestJson<RiotPresencesResponse>(
                `https://127.0.0.1:${port}/chat/v4/presences`,
                {
                    headers: { Authorization: authHeader },
                    allowSelfSignedLocal: true
                }
            ).catch(() => null),
            httpsRequestJson<{ puuid?: string; game_name?: string; game_tag?: string; }>(
                `https://127.0.0.1:${port}/chat/v1/session`,
                {
                    headers: { Authorization: authHeader },
                    allowSelfSignedLocal: true
                }
            ).catch(() => null)
        ]);

        if (sessionData?.puuid) selfIds.add(sessionData.puuid.trim().toLowerCase());
        if (sessionData?.game_name) {
            const selfLabel = sessionData.game_tag
                ? `${sessionData.game_name}#${sessionData.game_tag}`.toLowerCase()
                : sessionData.game_name.toLowerCase();
            selfIds.add(selfLabel);
        }

        const byId = new Map<string, RiotAllOnlineFriend & { priority: number; }>();
        for (const p of presencesData?.presences ?? []) {
            const gameName = p.game_name?.trim();
            const gameTag = p.game_tag?.trim();
            if (!gameName) continue;

            const state = (p.state ?? "").toLowerCase();
            const isOnline = state === "chat" || state === "dnd" || state === "away" || state === "online";
            if (!isOnline) continue;

            const displayId = gameTag ? `${gameName}#${gameTag}` : gameName;
            const key = displayId.toLowerCase();
            if (selfIds.has(key)) continue;

            const isGame = Boolean(p.product && p.product.toLowerCase() !== "riot_client");
            const priority = isGame ? 2 : 1;

            const existing = byId.get(key);
            if (existing && existing.priority >= priority) continue;

            const richDetail = p.product?.toLowerCase().includes("valorant")
                ? decodeRiotValorantDetail(p.private)
                : undefined;
            const game = richDetail ?? mapRiotProductName(p.product);

            byId.set(key, {
                riotId: displayId,
                game,
                statusText: game || "Çevrimiçi",
                source: "Yerel Riot Client",
                show: state,
                priority
            });
        }

        return Array.from(byId.values()).map(({ priority: _p, ...rest }) => rest);
    } catch {
        return [];
    }
}

export async function fetchAllRiotOnlineFriends(): Promise<RiotAllOnlineResult> {
    const warnings: string[] = [];
    const seen = new Set<string>();
    const selfIds = new Set<string>();
    const friends: RiotAllOnlineFriend[] = [];

    for (const acc of getRiotAccountsStatusImpl()) {
        if (acc.id) selfIds.add(acc.id.trim().toLowerCase());
        if (acc.label) selfIds.add(acc.label.trim().toLowerCase());
    }

    // 1. Local Riot Client (rich match/score info)
    const localFriends = await fetchAllRiotLocalOnlineFriends(selfIds);
    for (const f of localFriends) {
        const key = f.riotId.toLowerCase();
        if (seen.has(key) || selfIds.has(key)) continue;
        seen.add(key);
        friends.push(f);
    }

    // 2. All configured Riot cloud accounts (no watchlist filter, no cooldown, excludes own accounts)
    const cloudFriends = await fetchAllRiotCloudOnlineFriends(
        seen,
        warnings,
        {
            decodeValorantDetail: decodeRiotValorantDetail,
            mapProductName: mapRiotProductName
        },
        selfIds
    );
    friends.push(...cloudFriends);

    friends.sort((a, b) => {
        const ga = a.game ?? "zzz";
        const gb = b.game ?? "zzz";
        if (ga !== gb) return ga.localeCompare(gb, "tr");
        return a.riotId.localeCompare(b.riotId, "tr");
    });

    return {
        ok: true,
        friends,
        warnings
    };
}

export async function fetchCrossPlatformPresences(
    _e: IpcMainInvokeEvent,
    req: NativeFetchRequest
): Promise<NativeFetchResponse> {
    const presences: Record<string, PlatformPresence[]> = {};
    const warnings: string[] = [];

    if (!req?.entries?.length) {
        return {
            ok: true,
            presences,
            warnings,
            xboxAuthStatus: await getXboxAuthStatus(),
            riotAccounts: getRiotAccountsStatusImpl()
        };
    }

    await Promise.all([
        fetchSteamPresences(req.steamApiKey ?? "", req.entries, presences, warnings),
        fetchXboxPeopleHubPresences(req.xboxClientId ?? "", req.entries, presences, warnings),
        (async () => {
            // 1. Priority: Local Riot Client lockfile (zero-risk, rich match info)
            await fetchRiotLocalPresences(req.entries, presences);
            // 2. Fallback: Multi-account Riot Cloud (XMPP) for friends not found locally
            await fetchRiotCloudPresences(req.entries, presences, warnings, {
                decodeValorantDetail: decodeRiotValorantDetail,
                mapProductName: mapRiotProductName
            });
        })()
    ]);

    return {
        ok: true,
        presences,
        warnings,
        xboxAuthStatus: await getXboxAuthStatus(),
        riotAccounts: getRiotAccountsStatusImpl()
    };
}
