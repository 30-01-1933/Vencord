/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { app, BrowserWindow, safeStorage, session } from "electron";
import { existsSync, readFileSync, writeFileSync } from "fs";
import https from "https";
import { join } from "path";
import tls from "tls";

import type {
    PlatformPresence,
    RiotAccountStatus,
    RiotAllOnlineFriend,
    RiotAuthActionResult,
    WatchlistQueryEntry
} from "./types";

const RIOT_REDIRECT_URI = "https://playvalorant.com/opt_in";
const RIOT_AUTH_URL =
    "https://auth.riotgames.com/authorize"
    + "?redirect_uri=https%3A%2F%2Fplayvalorant.com%2Fopt_in"
    + "&client_id=play-valorant-web-prod"
    + "&response_type=token%20id_token"
    + "&nonce=1"
    + "&scope=account%20openid";

const RIOT_USER_AGENT = "RiotClient/96.0.0.2140620.2123886 rso-auth (Windows;10;;Professional, x64)";

const AFFINITY_CHAT_HOSTS: Record<string, { host: string; domain: string; }> = {
    as1: { host: "as1.chat.si.riotgames.com", domain: "as1.pvp.net" },
    ap1: { host: "ap1.chat.si.riotgames.com", domain: "ap1.pvp.net" },
    br1: { host: "br.chat.si.riotgames.com", domain: "br1.pvp.net" },
    eu: { host: "euw1.chat.si.riotgames.com", domain: "eu1.pvp.net" },
    eu1: { host: "euw1.chat.si.riotgames.com", domain: "eu1.pvp.net" },
    eu2: { host: "eun1.chat.si.riotgames.com", domain: "eu2.pvp.net" },
    eu3: { host: "euw1.chat.si.riotgames.com", domain: "eu1.pvp.net" },
    eun1: { host: "eun1.chat.si.riotgames.com", domain: "eu2.pvp.net" },
    euw1: { host: "euw1.chat.si.riotgames.com", domain: "eu1.pvp.net" },
    jp1: { host: "jp1.chat.si.riotgames.com", domain: "jp1.pvp.net" },
    kr1: { host: "kr1.chat.si.riotgames.com", domain: "kr1.pvp.net" },
    la1: { host: "la1.chat.si.riotgames.com", domain: "la1.pvp.net" },
    la2: { host: "la2.chat.si.riotgames.com", domain: "la2.pvp.net" },
    na: { host: "na2.chat.si.riotgames.com", domain: "na1.pvp.net" },
    na1: { host: "na2.chat.si.riotgames.com", domain: "na1.pvp.net" },
    oc1: { host: "oc1.chat.si.riotgames.com", domain: "oc1.pvp.net" },
    ru1: { host: "ru1.chat.si.riotgames.com", domain: "ru1.pvp.net" },
    sa1: { host: "sa1.chat.si.riotgames.com", domain: "sa1.pvp.net" },
    sa2: { host: "sa2.chat.si.riotgames.com", domain: "sa2.pvp.net" },
    sa3: { host: "sa3.chat.si.riotgames.com", domain: "sa3.pvp.net" },
    tr1: { host: "euw1.chat.si.riotgames.com", domain: "tr1.pvp.net" },
    tw2: { host: "tw2.chat.si.riotgames.com", domain: "tw2.pvp.net" },
    sea1: { host: "sa1.chat.si.riotgames.com", domain: "sa1.pvp.net" }
};

interface StoredRiotAccount {
    id: string;
    label: string;
    ssidCookie?: string;
    accessToken?: string;
    accessTokenExpiresAt?: number;
    pasToken?: string;
    affinity?: string;
    needsReauth: boolean;
}

interface RiotChatPresenceResult {
    riotId: string;
    product?: string;
    privatePayload?: string;
    show?: string;
}

interface RiotHelpers {
    decodeValorantDetail: (privateBase64?: string | null) => string | undefined;
    mapProductName: (product?: string) => string | undefined;
}

function getAccountsFilePath(): string {
    return join(app.getPath("userData"), "cpp-riot-accounts.bin");
}

function loadAccounts(): StoredRiotAccount[] {
    const filePath = getAccountsFilePath();
    if (!existsSync(filePath) || !safeStorage.isEncryptionAvailable()) return [];
    try {
        const encrypted = readFileSync(filePath);
        const parsed: unknown = JSON.parse(safeStorage.decryptString(encrypted));
        return Array.isArray(parsed) ? (parsed as StoredRiotAccount[]) : [];
    } catch {
        return [];
    }
}

function saveAccounts(accounts: StoredRiotAccount[]): boolean {
    if (!safeStorage.isEncryptionAvailable()) return false;
    try {
        const encrypted = safeStorage.encryptString(JSON.stringify(accounts));
        writeFileSync(getAccountsFilePath(), encrypted);
        return true;
    } catch {
        return false;
    }
}

function toStatusList(accounts: StoredRiotAccount[]): RiotAccountStatus[] {
    return accounts.map(a => ({
        id: a.id,
        label: a.label,
        region: a.affinity?.toUpperCase(),
        needsReauth: Boolean(a.needsReauth)
    }));
}

function decodeJwtPayload(jwt?: string): Record<string, unknown> | null {
    if (!jwt) return null;
    const parts = jwt.split(".");
    if (parts.length < 2) return null;
    try {
        const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const pad = b64.length % 4 === 0 ? "" : "=".repeat(4 - (b64.length % 4));
        const json = Buffer.from(b64 + pad, "base64").toString("utf8");
        const parsed: unknown = JSON.parse(json);
        return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
}

function extractTokensFromUrl(url: string): { accessToken?: string; idToken?: string; expiresIn?: number; } | null {
    if (!url.startsWith(RIOT_REDIRECT_URI)) return null;
    try {
        const parsed = new URL(url);
        const raw = parsed.hash ? parsed.hash.slice(1) : parsed.search.slice(1);
        const params = new URLSearchParams(raw);
        const accessToken = params.get("access_token") ?? undefined;
        const idToken = params.get("id_token") ?? undefined;
        const expiresInRaw = params.get("expires_in");
        const expiresIn = expiresInRaw ? Number(expiresInRaw) : 3600;
        if (!accessToken) return null;
        return { accessToken, idToken, expiresIn: Number.isFinite(expiresIn) ? expiresIn : 3600 };
    } catch {
        return null;
    }
}

function httpsGetJson(url: string, headers: Record<string, string>): Promise<{ status: number; body: string; headers: Record<string, string | string[] | undefined>; }> {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const req = https.request(
            {
                hostname: parsed.hostname,
                port: parsed.port || 443,
                path: `${parsed.pathname}${parsed.search}`,
                method: "GET",
                headers,
                timeout: 10000
            },
            res => {
                const chunks: Buffer[] = [];
                res.on("data", (chunk: Buffer) => chunks.push(chunk));
                res.on("end", () => {
                    resolve({
                        status: res.statusCode ?? 0,
                        body: Buffer.concat(chunks).toString("utf8"),
                        headers: res.headers as Record<string, string | string[] | undefined>
                    });
                });
            }
        );
        req.on("timeout", () => req.destroy(new Error("Request timeout")));
        req.on("error", reject);
        req.end();
    });
}

async function fetchPasAndAffinity(accessToken: string): Promise<{ pasToken: string; affinity: string; }> {
    const res = await httpsGetJson("https://riot-geo.pas.si.riotgames.com/pas/v1/service/chat", {
        Authorization: `Bearer ${accessToken}`,
        "User-Agent": RIOT_USER_AGENT,
        Accept: "application/json, text/plain"
    });

    if (res.status >= 400) {
        throw new Error(`PAS HTTP ${res.status}`);
    }

    const trimmed = res.body.trim();
    let pasToken: string | undefined;
    let bodyAffinity: string | undefined;

    if (trimmed.startsWith("{")) {
        const parsed = JSON.parse(trimmed) as { token?: string; affinities?: Record<string, string>; };
        pasToken = parsed.token;
        bodyAffinity = parsed.affinities?.live;
    } else if (trimmed.split(".").length === 3) {
        // Riot PAS endpoint returns the raw JWT string directly
        pasToken = trimmed.replace(/^"|"$/g, "");
    }

    if (!pasToken) {
        throw new Error("PAS token alınamadı");
    }

    const jwtPayload = decodeJwtPayload(pasToken);
    const jwtAffinity = typeof jwtPayload?.affinity === "string" ? jwtPayload.affinity : undefined;
    const affinity = (jwtAffinity || bodyAffinity || "eu1").toLowerCase();

    return { pasToken, affinity };
}

async function fetchAccountIdentity(accessToken: string, idToken?: string): Promise<{ id: string; label: string; }> {
    const payload = decodeJwtPayload(idToken) ?? decodeJwtPayload(accessToken);
    let sub = typeof payload?.sub === "string" ? payload.sub : "";
    let gameName = "";
    let tagLine = "";

    const acct = payload?.acct;
    if (acct && typeof acct === "object") {
        const a = acct as Record<string, unknown>;
        if (typeof a.game_name === "string") gameName = a.game_name;
        if (typeof a.tag_line === "string") tagLine = a.tag_line;
    }

    if (!sub || !gameName) {
        try {
            const infoRes = await httpsGetJson("https://auth.riotgames.com/userinfo", {
                Authorization: `Bearer ${accessToken}`,
                "User-Agent": RIOT_USER_AGENT,
                Accept: "application/json"
            });
            if (infoRes.status >= 200 && infoRes.status < 300) {
                const info = JSON.parse(infoRes.body) as {
                    sub?: string;
                    acct?: { game_name?: string; tag_line?: string; };
                };
                if (info.sub) sub = info.sub;
                if (info.acct?.game_name) gameName = info.acct.game_name;
                if (info.acct?.tag_line) tagLine = info.acct.tag_line;
            }
        } catch {
            // Fall back to JWT fields
        }
    }

    const id = sub || `${gameName || "riot"}-${Date.now()}`;
    const label = gameName && tagLine ? `${gameName}#${tagLine}` : gameName || sub.slice(0, 8) || "Riot Hesabı";
    return { id, label };
}

async function refreshViaSsidCookie(account: StoredRiotAccount): Promise<{ accessToken: string; expiresAt: number; ssidCookie?: string; } | null> {
    if (!account.ssidCookie) return null;
    try {
        const res = await httpsGetJson(RIOT_AUTH_URL, {
            Cookie: `ssid=${account.ssidCookie}`,
            "User-Agent": RIOT_USER_AGENT,
            Accept: "text/html,application/xhtml+xml"
        });
        const locationHeader = res.headers["location"];
        const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
        if (!location) return null;

        const tokens = extractTokensFromUrl(location);
        if (!tokens?.accessToken) return null;

        let nextSsid = account.ssidCookie;
        const setCookie = res.headers["set-cookie"];
        if (Array.isArray(setCookie)) {
            for (const line of setCookie) {
                const m = line.match(/(?:^|;\s*)ssid=([^;]+)/);
                if (m?.[1]) {
                    nextSsid = m[1];
                    break;
                }
            }
        }

        return {
            accessToken: tokens.accessToken,
            expiresAt: Date.now() + Math.max(60, (tokens.expiresIn ?? 3600) - 120) * 1000,
            ssidCookie: nextSsid
        };
    } catch {
        return null;
    }
}

function unescapeXml(str: string): string {
    return str
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&amp;/g, "&");
}

function getAttr(tag: string, attr: string): string | undefined {
    const regex = new RegExp(`${attr}\\s*=\\s*["']([^"']*)["']`, "i");
    const m = tag.match(regex);
    return m?.[1] ? unescapeXml(m[1]) : undefined;
}

function queryRiotXmppPresences(
    accessToken: string,
    pasToken: string,
    affinity: string,
    targetRiotIds: Set<string> | null,
    excludeIds?: Set<string>
): Promise<RiotChatPresenceResult[]> {
    const server = AFFINITY_CHAT_HOSTS[affinity.toLowerCase()] ?? {
        host: `${affinity.toLowerCase()}.chat.si.riotgames.com`,
        domain: `${affinity.toLowerCase()}.pvp.net`
    };

    return new Promise((resolve, reject) => {
        const results = new Map<string, RiotChatPresenceResult>();
        const jidToRiotId = new Map<string, string>();
        const puuidToRiotId = new Map<string, string>();
        let buffer = "";
        let rawArchive = "";
        let stage: "init" | "auth" | "bind" | "session" | "listening" = "init";
        let settled = false;
        let collectTimer: ReturnType<typeof setTimeout> | null = null;
        let hardTimer: ReturnType<typeof setTimeout> | null = null;

        const socket = tls.connect({
            host: server.host,
            port: 5223,
            servername: server.host,
            rejectUnauthorized: true
        });

        const extractRiotIdFromXml = (openTag: string, inner: string): string | undefined => {
            const idTag = inner.match(/<id\b[^>]*\/?>/i)?.[0];
            if (idTag) {
                const name = getAttr(idTag, "name");
                const tagline = getAttr(idTag, "tagline") ?? getAttr(idTag, "tag");
                if (name && tagline) return `${name}#${tagline}`;
                if (name) return name;
            }
            const attrName = getAttr(openTag, "name");
            const attrTag = getAttr(openTag, "tagline");
            if (attrName && attrTag) return `${attrName}#${attrTag}`;
            if (attrName && !attrName.includes("@")) return attrName;
            const lolTag = inner.match(/<lol\b[^>]*\/?>/i)?.[0];
            const lolName = lolTag ? getAttr(lolTag, "name") : undefined;
            if (lolName) return lolName;
            return undefined;
        };

        const parseRosterItems = (xml: string) => {
            // Match self-closing <item .../> first so it never swallows subsequent <item> blocks
            const itemRegex = /<item\b[^>]*\/>|<item\b[^>]*>([\s\S]*?)<\/item>/gi;
            let m: RegExpExecArray | null;
            while ((m = itemRegex.exec(xml)) !== null) {
                const full = m[0];
                const openTag = full.slice(0, full.indexOf(">") + 1);
                const inner = m[1] ?? "";
                const jid = getAttr(openTag, "jid")?.split("/")[0]?.toLowerCase();
                if (!jid) continue;

                const riotId = extractRiotIdFromXml(openTag, inner);
                if (riotId) {
                    jidToRiotId.set(jid, riotId);
                    const puuid = jid.split("@")[0];
                    if (puuid) puuidToRiotId.set(puuid, riotId);
                }
            }
        };

        const parsePresenceStanzas = (xml: string) => {
            const presRegex = /<presence\b[^>]*>([\s\S]*?)<\/presence>/gi;
            let m: RegExpExecArray | null;
            while ((m = presRegex.exec(xml)) !== null) {
                const openTag = m[0].slice(0, m[0].indexOf(">") + 1);
                const inner = m[1] ?? "";
                const typeAttr = getAttr(openTag, "type")?.toLowerCase();
                if (typeAttr === "unavailable") continue;

                const fromJid = getAttr(openTag, "from")?.split("/")[0]?.toLowerCase();
                if (!fromJid) continue;
                const puuid = fromJid.split("@")[0] ?? "";

                const inlineRiotId = extractRiotIdFromXml(openTag, inner);
                const resolvedRiotId = inlineRiotId
                    ?? jidToRiotId.get(fromJid)
                    ?? (puuid ? puuidToRiotId.get(puuid) : undefined)
                    ?? puuid;
                if (!resolvedRiotId) continue;

                const matchKey = resolvedRiotId.toLowerCase();
                if (excludeIds && (excludeIds.has(puuid) || excludeIds.has(matchKey))) continue;
                if (targetRiotIds && !targetRiotIds.has(matchKey)) continue;

                const showMatch = inner.match(/<show>([^<]+)<\/show>/i);
                const show = showMatch?.[1]?.trim().toLowerCase() ?? "";

                // Skip Riot Mobile / offline presences completely
                if (show === "mobile" || show === "offline") continue;

                const valMatch = inner.match(/<valorant\b[^>]*>([\s\S]*?)<\/valorant>/i);
                const lolMatch = inner.match(/<league_of_legends\b[^>]*>([\s\S]*?)<\/league_of_legends>/i);
                const tftMatch = inner.match(/<teamfight_tactics\b[^>]*>([\s\S]*?)<\/teamfight_tactics>/i);
                const lorMatch = inner.match(/<bacon\b[^>]*>([\s\S]*?)<\/bacon>/i);
                const keystoneMatch = inner.match(/<keystone\b[^>]*>([\s\S]*?)<\/keystone>/i);

                const getSt = (block?: string): string =>
                    block?.match(/<st>([^<]+)<\/st>/i)?.[1]?.trim().toLowerCase() ?? "";
                const isActiveSt = (st: string): boolean =>
                    st === "chat" || st === "dnd" || st === "away" || st === "online";

                let product = "";
                let privatePayload: string | undefined;

                if (valMatch?.[1] && isActiveSt(getSt(valMatch[1]) || show)) {
                    product = "valorant";
                    privatePayload = valMatch[1].match(/<p>([\s\S]*?)<\/p>/i)?.[1]?.trim();
                } else if (lolMatch?.[1] && isActiveSt(getSt(lolMatch[1]) || show)) {
                    product = "league_of_legends";
                } else if (tftMatch?.[1] && isActiveSt(getSt(tftMatch[1]) || show)) {
                    product = "teamfight_tactics";
                } else if (lorMatch?.[1] && isActiveSt(getSt(lorMatch[1]) || show)) {
                    product = "bacon";
                } else if (keystoneMatch?.[1] && (getSt(keystoneMatch[1]) === "chat" || getSt(keystoneMatch[1]) === "dnd")) {
                    product = "riot_client";
                } else if (!valMatch && !lolMatch && !tftMatch && !lorMatch && !keystoneMatch && (show === "chat" || show === "dnd")) {
                    product = "riot_client";
                } else {
                    continue;
                }

                const existing = results.get(matchKey);
                if (!existing || (existing.product === "riot_client" && product !== "riot_client")) {
                    results.set(matchKey, {
                        riotId: resolvedRiotId,
                        product,
                        privatePayload: privatePayload ? unescapeXml(privatePayload) : undefined,
                        show: show || "chat"
                    });
                }
            }
        };

        const finish = (err?: Error) => {
            if (settled) return;
            settled = true;
            if (collectTimer) clearTimeout(collectTimer);
            if (hardTimer) clearTimeout(hardTimer);
            try {
                if (!socket.destroyed) {
                    socket.write("</stream:stream>");
                    socket.end();
                }
            } catch {
                // Ignore close errors
            }
            if (err) {
                reject(err);
                return;
            }
            if (rawArchive) {
                parseRosterItems(rawArchive);
                parsePresenceStanzas(rawArchive);
            }
            resolve(Array.from(results.values()));
        };

        const openStream = () => {
            socket.write(
                `<?xml version="1.0"?><stream:stream to="${server.domain}" version="1.0" xmlns="jabber:client" xmlns:stream="http://etherx.jabber.org/streams">`
            );
        };

        hardTimer = setTimeout(() => {
            if (stage !== "listening") {
                finish(new Error(`Riot XMPP zaman aşımı (aşama: ${stage}, sunucu: ${server.host})`));
            } else {
                finish();
            }
        }, 9000);

        socket.on("secureConnect", () => {
            openStream();
        });

        socket.on("data", (chunk: Buffer) => {
            const text = chunk.toString("utf8");
            buffer += text;

            if (stage === "init" && /<\/stream:features>/i.test(buffer)) {
                buffer = "";
                stage = "auth";
                socket.write(
                    `<auth mechanism="X-Riot-RSO-PAS" xmlns="urn:ietf:params:xml:ns:xmpp-sasl">`
                    + `<rso_token>${accessToken}</rso_token>`
                    + `<pas_token>${pasToken}</pas_token>`
                    + `</auth>`
                );
                return;
            }

            if (stage === "auth") {
                if (/<success\b/i.test(buffer)) {
                    buffer = "";
                    stage = "bind";
                    openStream();
                } else if (/<failure\b/i.test(buffer)) {
                    finish(new Error("Riot XMPP kimlik doğrulama reddedildi"));
                }
                return;
            }

            if (stage === "bind" && /<\/stream:features>/i.test(buffer)) {
                buffer = "";
                stage = "session";
                socket.write(
                    `<iq id="_xmpp_bind1" type="set"><bind xmlns="urn:ietf:params:xml:ns:xmpp-bind"><resource>RC-CPP</resource></bind></iq>`
                );
                return;
            }

            if (stage === "session" && /id=["']_xmpp_bind1["']/i.test(buffer)) {
                buffer = "";
                stage = "listening";
                socket.write(`<iq id="_xmpp_session1" type="set"><session xmlns="urn:ietf:params:xml:ns:xmpp-session"/></iq>`);
                socket.write(`<iq id="_xmpp_roster_riot1" type="get"><query xmlns="jabber:iq:riotgames:roster"/></iq>`);
                socket.write(`<iq id="_xmpp_roster1" type="get"><query xmlns="jabber:iq:roster"/></iq>`);
                socket.write(`<presence/>`);
                collectTimer = setTimeout(() => finish(), 3500);
                return;
            }

            if (stage === "listening") {
                if (rawArchive.length < 2_000_000) {
                    rawArchive += text;
                }
            }
        });

        socket.on("error", err => finish(err));
        socket.on("close", () => finish());
    });
}

export function getRiotAccountsStatus(): RiotAccountStatus[] {
    return toStatusList(loadAccounts());
}

export async function addRiotAccountLogin(): Promise<RiotAuthActionResult> {
    if (!safeStorage.isEncryptionAvailable()) {
        return {
            accounts: toStatusList(loadAccounts()),
            safeStorageAvailable: false,
            error: "Electron safeStorage şifreleme kullanılamıyor; Riot oturumu güvenli saklanamıyor."
        };
    }

    const partition = `cpp-riot-oauth-${Date.now()}`;
    const ses = session.fromPartition(partition);

    const result = await new Promise<{ accessToken?: string; idToken?: string; expiresIn?: number; ssidCookie?: string; error?: string; }>((resolve) => {
        let settled = false;
        const finish = (val: { accessToken?: string; idToken?: string; expiresIn?: number; ssidCookie?: string; error?: string; }) => {
            if (settled) return;
            settled = true;
            resolve(val);
        };

        const win = new BrowserWindow({
            width: 520,
            height: 740,
            autoHideMenuBar: true,
            title: "Riot Games Girişi (Bulut Arkadaş Listesi)",
            backgroundColor: "#ffffff",
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                sandbox: true,
                partition
            }
        });

        const cleanUa = win.webContents.getUserAgent()
            .replace(/\s*discord\/[^\s]+/gi, "")
            .replace(/\s*Electron\/[^\s]+/gi, "");
        win.webContents.setUserAgent(cleanUa);

        const handleUrl = async (url: string, event?: Electron.Event) => {
            const tokens = extractTokensFromUrl(url);
            if (!tokens) return;
            event?.preventDefault();

            let ssidCookie: string | undefined;
            try {
                const cookies = await ses.cookies.get({ url: "https://auth.riotgames.com", name: "ssid" });
                ssidCookie = cookies[0]?.value;
            } catch {
                // Cookie extraction is optional (access_token still works until expiry)
            }

            finish({ ...tokens, ssidCookie });
            if (!win.isDestroyed()) win.close();
        };

        win.webContents.setWindowOpenHandler(({ url }) => {
            if (extractTokensFromUrl(url)) {
                void handleUrl(url);
            } else {
                void win.loadURL(url).catch(() => {});
            }
            return { action: "deny" };
        });

        win.webContents.on("will-navigate", (event, url) => {
            void handleUrl(url, event);
        });
        win.webContents.on("will-redirect", (event, url) => {
            void handleUrl(url, event);
        });
        win.webContents.on("did-navigate", (_event, url) => {
            void handleUrl(url);
        });
        win.webContents.on("did-navigate-in-page", (_event, url) => {
            void handleUrl(url);
        });
        win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
            if (!isMainFrame || errorCode === -3) return;
            if (validatedURL.startsWith(RIOT_REDIRECT_URI)) return;
            finish({ error: `Riot giriş sayfası yüklenemedi (${errorCode}): ${errorDescription}` });
            if (!win.isDestroyed()) win.close();
        });
        win.on("closed", () => finish({}));

        void win.loadURL(RIOT_AUTH_URL).catch((err: unknown) => {
            finish({ error: err instanceof Error ? err.message : "Riot giriş penceresi açılamadı." });
            if (!win.isDestroyed()) win.close();
        });
    });

    if (!result.accessToken) {
        return {
            accounts: toStatusList(loadAccounts()),
            safeStorageAvailable: true,
            error: result.error || "Riot girişi iptal edildi veya token alınamadı."
        };
    }

    try {
        const identity = await fetchAccountIdentity(result.accessToken, result.idToken);
        const { pasToken, affinity } = await fetchPasAndAffinity(result.accessToken);

        const accounts = loadAccounts().filter(a => a.id !== identity.id);
        accounts.push({
            id: identity.id,
            label: identity.label,
            ssidCookie: result.ssidCookie,
            accessToken: result.accessToken,
            accessTokenExpiresAt: Date.now() + Math.max(60, (result.expiresIn ?? 3600) - 120) * 1000,
            pasToken,
            affinity,
            needsReauth: false
        });
        saveAccounts(accounts);

        return {
            accounts: toStatusList(accounts),
            safeStorageAvailable: true,
            addedLabel: identity.label
        };
    } catch (err) {
        return {
            accounts: toStatusList(loadAccounts()),
            safeStorageAvailable: true,
            error: err instanceof Error ? err.message : "Riot hesap bilgileri alınamadı."
        };
    }
}

export function removeRiotAccount(accountId: string): RiotAuthActionResult {
    const next = loadAccounts().filter(a => a.id !== accountId);
    saveAccounts(next);
    return {
        accounts: toStatusList(next),
        safeStorageAvailable: safeStorage.isEncryptionAvailable()
    };
}

export async function fetchRiotCloudPresences(
    entries: WatchlistQueryEntry[],
    out: Record<string, PlatformPresence[]>,
    warnings: string[],
    helpers: RiotHelpers
): Promise<void> {
    const pendingEntries = entries.filter(e => {
        const riotId = e.accounts.riotId?.trim();
        if (!riotId) return false;
        const alreadyHasRiot = (out[e.discordUserId] ?? []).some(p => p.platform === "riot");
        return !alreadyHasRiot;
    });
    if (!pendingEntries.length) return;

    const accounts = loadAccounts();
    if (!accounts.length) return;

    const targetMap = new Map<string, string[]>();
    for (const entry of pendingEntries) {
        const norm = (entry.accounts.riotId ?? "").trim().toLowerCase();
        if (!norm) continue;
        const list = targetMap.get(norm) ?? [];
        list.push(entry.discordUserId);
        targetMap.set(norm, list);
    }

    const targetIds = new Set(targetMap.keys());
    let accountsDirty = false;
    const now = Date.now();

    for (const account of accounts) {
        if (targetIds.size === 0) break;

        let accessToken = account.accessToken && (account.accessTokenExpiresAt ?? 0) > Date.now()
            ? account.accessToken
            : undefined;
        let pasToken = account.pasToken;
        let affinity = account.affinity;

        if (!accessToken) {
            const refreshed = await refreshViaSsidCookie(account);
            if (!refreshed) {
                if (!account.needsReauth) {
                    account.needsReauth = true;
                    accountsDirty = true;
                }
                warnings.push(`Riot (${account.label}): Oturum süresi doldu, ayarlardan yeniden giriş yapın.`);
                continue;
            }
            accessToken = refreshed.accessToken;
            account.accessToken = refreshed.accessToken;
            account.accessTokenExpiresAt = refreshed.expiresAt;
            if (refreshed.ssidCookie) account.ssidCookie = refreshed.ssidCookie;
            pasToken = undefined;
            accountsDirty = true;
        }

        try {
            if (!pasToken || !affinity) {
                const pas = await fetchPasAndAffinity(accessToken);
                pasToken = pas.pasToken;
                affinity = pas.affinity;
                account.pasToken = pasToken;
                account.affinity = affinity;
                account.needsReauth = false;
                accountsDirty = true;
            }

            const xmppResults = await queryRiotXmppPresences(accessToken, pasToken, affinity, targetIds);
            if (account.needsReauth) {
                account.needsReauth = false;
                accountsDirty = true;
            }

            for (const item of xmppResults) {
                const matchKey = item.riotId.toLowerCase();
                const discordIds = targetMap.get(matchKey) ?? [];
                const richDetail = item.product === "valorant"
                    ? helpers.decodeValorantDetail(item.privatePayload)
                    : undefined;
                const game = richDetail ?? helpers.mapProductName(item.product);

                for (const dId of discordIds) {
                    const arr = out[dId] ?? [];
                    if (!arr.some(p => p.platform === "riot")) {
                        arr.push({
                            platform: "riot",
                            online: true,
                            game,
                            statusText: game || "Çevrimiçi",
                            updatedAt: now
                        });
                        out[dId] = arr;
                    }
                }
                targetIds.delete(matchKey);
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Bağlantı hatası";
            if (msg.includes("401") || msg.includes("kimlik doğrulama")) {
                account.accessToken = undefined;
                account.pasToken = undefined;
                account.needsReauth = true;
                accountsDirty = true;
                warnings.push(`Riot (${account.label}): Yeniden giriş gerekli.`);
            } else {
                warnings.push(`Riot (${account.label}): ${msg}`);
            }
        }
    }

    if (accountsDirty) {
        saveAccounts(accounts);
    }
}

export async function fetchAllRiotCloudOnlineFriends(
    existingKeys: Set<string>,
    warnings: string[],
    helpers: RiotHelpers,
    extraExcludeIds?: Set<string>
): Promise<RiotAllOnlineFriend[]> {
    const accounts = loadAccounts();
    if (!accounts.length) return [];

    const selfIds = new Set<string>(extraExcludeIds ? Array.from(extraExcludeIds) : []);
    for (const acc of accounts) {
        if (acc.id) selfIds.add(acc.id.trim().toLowerCase());
        if (acc.label) selfIds.add(acc.label.trim().toLowerCase());
    }

    const out: RiotAllOnlineFriend[] = [];
    let accountsDirty = false;

    for (const account of accounts) {
        let accessToken = account.accessToken && (account.accessTokenExpiresAt ?? 0) > Date.now()
            ? account.accessToken
            : undefined;
        let pasToken = account.pasToken;
        let affinity = account.affinity;

        if (!accessToken) {
            const refreshed = await refreshViaSsidCookie(account);
            if (!refreshed) {
                if (!account.needsReauth) {
                    account.needsReauth = true;
                    accountsDirty = true;
                }
                warnings.push(`Riot (${account.label}): Oturum süresi doldu, ayarlardan yeniden giriş yapın.`);
                continue;
            }
            accessToken = refreshed.accessToken;
            account.accessToken = refreshed.accessToken;
            account.accessTokenExpiresAt = refreshed.expiresAt;
            if (refreshed.ssidCookie) account.ssidCookie = refreshed.ssidCookie;
            pasToken = undefined;
            accountsDirty = true;
        }

        try {
            if (!pasToken || !affinity) {
                const pas = await fetchPasAndAffinity(accessToken);
                pasToken = pas.pasToken;
                affinity = pas.affinity;
                account.pasToken = pasToken;
                account.affinity = affinity;
                account.needsReauth = false;
                accountsDirty = true;
            }

            const xmppResults = await queryRiotXmppPresences(accessToken, pasToken, affinity, null, selfIds);
            if (account.needsReauth) {
                account.needsReauth = false;
                accountsDirty = true;
            }

            for (const item of xmppResults) {
                const key = item.riotId.trim().toLowerCase();
                if (!key || existingKeys.has(key)) continue;
                existingKeys.add(key);

                const richDetail = item.product === "valorant"
                    ? helpers.decodeValorantDetail(item.privatePayload)
                    : undefined;
                const game = richDetail ?? helpers.mapProductName(item.product);

                out.push({
                    riotId: item.riotId,
                    game,
                    statusText: game || "Çevrimiçi",
                    source: account.label,
                    show: item.show
                });
            }
        } catch (err) {
            const msg = err instanceof Error ? err.message : "Bağlantı hatası";
            if (msg.includes("401") || msg.includes("kimlik doğrulama")) {
                account.accessToken = undefined;
                account.pasToken = undefined;
                account.needsReauth = true;
                accountsDirty = true;
                warnings.push(`Riot (${account.label}): Yeniden giriş gerekli.`);
            } else {
                warnings.push(`Riot (${account.label}): ${msg}`);
            }
        }
    }

    if (accountsDirty) {
        saveAccounts(accounts);
    }

    return out;
}
