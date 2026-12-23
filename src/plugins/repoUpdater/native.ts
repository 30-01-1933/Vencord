/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFile } from "child_process";
import { app, IpcMainInvokeEvent } from "electron";
import { existsSync } from "fs";
import { homedir } from "os";
import { dirname, join } from "path";

export interface UpdateCheckResult {
    ok: boolean;
    repoDir?: string;
    behindCount: number;
    commits: string[];
    error?: string;
}

export interface PullBuildResult {
    ok: boolean;
    repoDir?: string;
    ranInstall: boolean;
    output?: string;
    error?: string;
}

function findRepoDir(overridePath?: string): string | null {
    const candidates: string[] = [];
    if (overridePath?.trim()) candidates.push(overridePath.trim());
    if (process.env.VENCORD_USER_DATA_DIR) candidates.push(process.env.VENCORD_USER_DATA_DIR);
    candidates.push(join(homedir(), "Vencord"));
    // Current dev directory when running from Vencord's dist/
    candidates.push(dirname(__dirname));
    candidates.push(join(homedir(), ".gemini", "antigravity", "scratch", "Vencord"));

    for (const dir of candidates) {
        if (dir && existsSync(join(dir, ".git")) && existsSync(join(dir, "package.json"))) {
            return dir;
        }
    }
    return null;
}

const PORTABLE_TOOLS_DIR = "C:\\Users\\T\\.gemini\\antigravity\\brain\\dcba2881-2e81-4287-9bc8-33e08733329f\\scratch\\tools";
const PORTABLE_NODE_DIR = join(PORTABLE_TOOLS_DIR, "node-v22.14.0-win-x64");
const PORTABLE_GIT_BIN = join(PORTABLE_TOOLS_DIR, "mingit", "cmd");

function findExecutable(name: "git" | "pnpm"): string {
    if (name === "git") {
        const gitPaths = [
            "C:\\Program Files\\Git\\cmd\\git.exe",
            "C:\\Program Files (x86)\\Git\\cmd\\git.exe",
            join(homedir(), "AppData", "Local", "Programs", "Git", "cmd", "git.exe"),
            join(PORTABLE_GIT_BIN, "git.exe")
        ];
        for (const p of gitPaths) {
            if (existsSync(p)) return p;
        }
        return "git";
    }

    const pnpmPaths = [
        join(process.env.APPDATA ?? "", "npm", "pnpm.cmd"),
        "C:\\Program Files\\nodejs\\pnpm.cmd",
        join(PORTABLE_NODE_DIR, "pnpm.cmd")
    ];
    for (const p of pnpmPaths) {
        if (p && existsSync(p)) return p;
    }
    return process.platform === "win32" ? "pnpm.cmd" : "pnpm";
}

function buildExecEnv(): NodeJS.ProcessEnv {
    const extraDirs: string[] = [];
    if (existsSync(PORTABLE_NODE_DIR)) extraDirs.push(PORTABLE_NODE_DIR);
    if (existsSync(PORTABLE_GIT_BIN)) extraDirs.push(PORTABLE_GIT_BIN);
    if (!extraDirs.length) return process.env;
    return {
        ...process.env,
        PATH: `${extraDirs.join(";")};${process.env.PATH ?? ""}`
    };
}

function runCmd(cmd: string, args: string[], cwd: string, timeoutMs = 120000): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(
            cmd,
            args,
            {
                cwd,
                timeout: timeoutMs,
                windowsHide: true,
                env: buildExecEnv(),
                shell: process.platform === "win32" && cmd.toLowerCase().endsWith(".cmd")
            },
            (err, stdout, stderr) => {
                if (err) {
                    const msg = (err as any)?.code === "ENOENT"
                        ? `'${cmd}' bu bilgisayarda bulunamadı. Lütfen Git / Node.js kurulu olduğundan emin olun.`
                        : (stderr || stdout || err.message).trim();
                    reject(new Error(msg));
                    return;
                }
                resolve((stdout || "").trim());
            }
        );
    });
}

let isUpdating = false;

async function getTrackingRef(git: string, repoDir: string): Promise<string> {
    const upstream = await runCmd(git, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], repoDir, 10000)
        .catch(() => "");
    if (upstream) return upstream;
    const branch = await runCmd(git, ["rev-parse", "--abbrev-ref", "HEAD"], repoDir, 10000)
        .catch(() => "main");
    return `origin/${branch || "main"}`;
}

export async function checkRepoUpdates(
    _e: IpcMainInvokeEvent,
    overridePath?: string
): Promise<UpdateCheckResult> {
    const repoDir = findRepoDir(overridePath);
    if (!repoDir) {
        return {
            ok: false,
            behindCount: 0,
            commits: [],
            error: "Vencord Git klasörü bulunamadı. Ayarlardan klasör yolunu belirtin (ör. C:\\Users\\...\\Vencord)."
        };
    }

    const git = findExecutable("git");
    try {
        await runCmd(git, ["fetch", "--quiet"], repoDir, 30000);
        const trackingRef = await getTrackingRef(git, repoDir);
        const countOut = await runCmd(git, ["rev-list", "--count", `HEAD..${trackingRef}`], repoDir, 15000);
        const behindCount = parseInt(countOut || "0", 10) || 0;

        let commits: string[] = [];
        if (behindCount > 0) {
            const logOut = await runCmd(git, ["log", "--oneline", "-n", "6", `HEAD..${trackingRef}`], repoDir, 15000)
                .catch(() => "");
            commits = logOut ? logOut.split(/\r?\n/).filter(Boolean) : [];
        }

        return { ok: true, repoDir, behindCount, commits };
    } catch (err: any) {
        return {
            ok: false,
            repoDir,
            behindCount: 0,
            commits: [],
            error: err?.message ?? "Güncelleme kontrolü başarısız oldu."
        };
    }
}

export async function pullAndBuild(
    _e: IpcMainInvokeEvent,
    overridePath?: string
): Promise<PullBuildResult> {
    if (isUpdating) {
        return {
            ok: false,
            ranInstall: false,
            error: "Bir güncelleme veya derleme işlemi zaten devam ediyor."
        };
    }

    const repoDir = findRepoDir(overridePath);
    if (!repoDir) {
        return {
            ok: false,
            ranInstall: false,
            error: "Vencord Git klasörü bulunamadı."
        };
    }

    const git = findExecutable("git");
    const pnpm = findExecutable("pnpm");

    isUpdating = true;
    try {
        await runCmd(git, ["fetch", "--quiet"], repoDir, 30000);
        const trackingRef = await getTrackingRef(git, repoDir);
        const changedFiles = await runCmd(git, ["diff", "--name-only", `HEAD..${trackingRef}`], repoDir, 15000)
            .catch(() => "");
        const needsInstall = /package\.json|pnpm-lock\.yaml/i.test(changedFiles);

        await runCmd(git, ["pull", "--ff-only"], repoDir, 60000);

        if (needsInstall) {
            await runCmd(pnpm, ["install"], repoDir, 180000);
        }

        const buildOut = await runCmd(pnpm, ["build"], repoDir, 120000);
        return {
            ok: true,
            repoDir,
            ranInstall: needsInstall,
            output: buildOut.slice(-400)
        };
    } catch (err: any) {
        return {
            ok: false,
            repoDir,
            ranInstall: false,
            error: err?.message ?? "Güncelleme veya derleme sırasında hata oluştu."
        };
    } finally {
        isUpdating = false;
    }
}

export async function restartDiscord(): Promise<void> {
    app.relaunch();
    app.exit(0);
}
