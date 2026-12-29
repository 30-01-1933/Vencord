/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { spawn } from "child_process";
import { app, globalShortcut, IpcMainInvokeEvent } from "electron";
import { cpSync, existsSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";

export type BrowserChoice = "auto" | "chrome" | "edge" | "brave" | "firefox";

interface BrowserCandidate {
    id: Exclude<BrowserChoice, "auto">;
    name: string;
    isFirefox?: boolean;
    paths: string[];
}

const BROWSER_CANDIDATES: BrowserCandidate[] = [
    {
        id: "chrome",
        name: "Google Chrome",
        paths: [
            join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "Google\\Chrome\\Application\\chrome.exe"),
            join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Google\\Chrome\\Application\\chrome.exe"),
            join(process.env["LOCALAPPDATA"] ?? "", "Google\\Chrome\\Application\\chrome.exe")
        ]
    },
    {
        id: "edge",
        name: "Microsoft Edge",
        paths: [
            join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Microsoft\\Edge\\Application\\msedge.exe"),
            join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "Microsoft\\Edge\\Application\\msedge.exe"),
            join(process.env["LOCALAPPDATA"] ?? "", "Microsoft\\Edge\\Application\\msedge.exe")
        ]
    },
    {
        id: "brave",
        name: "Brave",
        paths: [
            join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
            join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
            join(process.env["LOCALAPPDATA"] ?? "", "BraveSoftware\\Brave-Browser\\Application\\brave.exe")
        ]
    },
    {
        id: "firefox",
        name: "Mozilla Firefox",
        isFirefox: true,
        paths: [
            join(process.env["PROGRAMFILES"] ?? "C:\\Program Files", "Mozilla Firefox\\firefox.exe"),
            join(process.env["PROGRAMFILES(X86)"] ?? "C:\\Program Files (x86)", "Mozilla Firefox\\firefox.exe"),
            join(process.env["LOCALAPPDATA"] ?? "", "Mozilla Firefox\\firefox.exe")
        ]
    }
];

function findBrowserExecutable(choice: BrowserChoice): { candidate: BrowserCandidate; exePath: string; } | null {
    const ordered = choice === "auto"
        ? BROWSER_CANDIDATES
        : BROWSER_CANDIDATES.filter(b => b.id === choice);

    for (const candidate of ordered) {
        for (const exePath of candidate.paths) {
            if (exePath && existsSync(exePath)) {
                return { candidate, exePath };
            }
        }
    }
    return null;
}

export async function detectInstalledBrowsers(): Promise<Array<{ id: string; name: string; }>> {
    const found: Array<{ id: string; name: string; }> = [];
    for (const candidate of BROWSER_CANDIDATES) {
        if (candidate.paths.some(p => p && existsSync(p))) {
            found.push({ id: candidate.id, name: candidate.name });
        }
    }
    return found;
}

/**
 * Launches the chosen browser with an isolated temporary profile directory and
 * software compositing flags to prevent DirectComposition / MPO black frames.
 */
export async function launchCleanBrowser(
    _e: IpcMainInvokeEvent,
    choice: BrowserChoice = "auto"
): Promise<{ ok: boolean; browserName?: string; error?: string; }> {
    const found = findBrowserExecutable(choice);
    if (!found) {
        return {
            ok: false,
            error: "Seçili tarayıcı sistemde bulunamadı. Lütfen ayarlardan başka bir tarayıcı seçin."
        };
    }

    const { candidate, exePath } = found;
    const legacyProfileDir = join(tmpdir(), `csb-clean-browser-${candidate.id}`);
    const profileDir = join(app.getPath("userData"), `csb-clean-browser-${candidate.id}`);

    try {
        if (!existsSync(profileDir) && existsSync(legacyProfileDir)) {
            try {
                cpSync(legacyProfileDir, profileDir, { recursive: true });
            } catch {
                // If legacy migration fails, fall through and create a fresh persistent profile
            }
        }
        mkdirSync(profileDir, { recursive: true });

        if (candidate.isFirefox) {
            const child = spawn(exePath, ["-profile", profileDir, "-no-remote"], {
                detached: true,
                stdio: "ignore",
                env: {
                    ...process.env,
                    MOZ_WEBRENDER: "0",
                    MOZ_ACCELERATED: "0"
                }
            });
            child.unref();
        } else {
            const args = [
                `--user-data-dir=${profileDir}`,
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-gpu-compositing",
                "--disable-features=UseDCompPresenter,HardwareMediaKeyHandling"
            ];
            const child = spawn(exePath, args, {
                detached: true,
                stdio: "ignore"
            });
            child.unref();
        }

        return { ok: true, browserName: candidate.name };
    } catch (err: any) {
        return {
            ok: false,
            error: err?.message ?? "Tarayıcı başlatılamadı."
        };
    }
}

let registeredFallback: string | null = null;
let willQuitRegistered = false;

function ensureWillQuitCleanup(): void {
    if (willQuitRegistered) return;
    willQuitRegistered = true;
    app.on("will-quit", () => {
        if (!registeredFallback) return;
        try {
            globalShortcut.unregister(registeredFallback);
        } catch {
            // Ignore cleanup errors on exit
        }
        registeredFallback = null;
    });
}

export async function registerFallbackShortcut(e: IpcMainInvokeEvent, accelerator: string): Promise<boolean> {
    ensureWillQuitCleanup();
    if (registeredFallback) {
        try {
            globalShortcut.unregister(registeredFallback);
        } catch {
            // Ignore cleanup errors
        }
        registeredFallback = null;
    }

    if (!accelerator) return false;

    const webContents = e.sender;
    try {
        const ok = globalShortcut.register(accelerator, () => {
            if (!webContents.isDestroyed()) {
                webContents.executeJavaScript("window.__csbStreamToggle?.()").catch(() => { });
            }
        });
        if (ok) registeredFallback = accelerator;
        return ok;
    } catch {
        return false;
    }
}

export async function unregisterFallbackShortcut(): Promise<void> {
    if (!registeredFallback) return;
    try {
        globalShortcut.unregister(registeredFallback);
    } catch {
        // Ignore cleanup errors
    }
    registeredFallback = null;
}
