/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFile } from "child_process";
import { IpcMainInvokeEvent } from "electron";

export interface WindowsMicStatus {
    ok: boolean;
    percent?: number;
    db?: number;
    error?: string;
}

const CORE_AUDIO_CS = `
using System;
using System.Globalization;
using System.Runtime.InteropServices;

public class CppWinMic {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    class MMDeviceEnumerator {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDeviceEnumerator {
        int NotImpl1();
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IMMDevice {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
    }

    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAudioEndpointVolume {
        int RegisterControlChangeNotify(IntPtr pNotify);
        int UnregisterControlChangeNotify(IntPtr pNotify);
        int GetChannelCount(out uint pnChannelCount);
        int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
        int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
        int GetMasterVolumeLevel(out float pfLevelDB);
        int GetMasterVolumeLevelScalar(out float pfLevel);
    }

    static IAudioEndpointVolume GetMic() {
        var enumerator = (IMMDeviceEnumerator)(new MMDeviceEnumerator());
        IMMDevice device;
        enumerator.GetDefaultAudioEndpoint(1, 0, out device);
        Guid iid = typeof(IAudioEndpointVolume).GUID;
        object obj;
        device.Activate(ref iid, 23, IntPtr.Zero, out obj);
        return (IAudioEndpointVolume)obj;
    }

    public static string GetStatus() {
        var vol = GetMic();
        float scalar = 0f, db = 0f;
        vol.GetMasterVolumeLevelScalar(out scalar);
        vol.GetMasterVolumeLevel(out db);
        int pct = (int)Math.Round(scalar * 100f);
        return pct.ToString(CultureInfo.InvariantCulture) + "|" + db.ToString("F1", CultureInfo.InvariantCulture);
    }

    public static string SetPercent(int percent) {
        if (percent < 0) percent = 0;
        if (percent > 100) percent = 100;
        var vol = GetMic();
        Guid ctx = Guid.Empty;
        vol.SetMasterVolumeLevelScalar(percent / 100f, ref ctx);
        return GetStatus();
    }
}
`;

function runMicPowerShell(actionCall: string): Promise<WindowsMicStatus> {
    if (process.platform !== "win32") {
        return Promise.resolve({ ok: false, error: "Bu özellik yalnızca Windows'ta desteklenir." });
    }

    const script = `Add-Type -TypeDefinition @'\n${CORE_AUDIO_CS}\n'@\n${actionCall}`;
    return new Promise(resolve => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
            { timeout: 10000, windowsHide: true },
            (err, stdout, stderr) => {
                if (err) {
                    resolve({ ok: false, error: stderr?.trim() || err.message });
                    return;
                }
                const line = stdout.trim().split(/\r?\n/).pop() ?? "";
                const parts = line.split("|");
                if (parts.length !== 2) {
                    resolve({ ok: false, error: "Windows mikrofon seviyesi okunamadı." });
                    return;
                }
                const percent = Number(parts[0]);
                const db = Number(parts[1]);
                if (!Number.isFinite(percent) || !Number.isFinite(db)) {
                    resolve({ ok: false, error: "Geçersiz mikrofon değeri." });
                    return;
                }
                resolve({ ok: true, percent, db });
            }
        );
    });
}

export async function getWindowsMicLevel(): Promise<WindowsMicStatus> {
    return runMicPowerShell("[CppWinMic]::GetStatus()");
}

export async function setWindowsMicLevel(
    _e: IpcMainInvokeEvent,
    percent: number
): Promise<WindowsMicStatus> {
    const safe = Math.min(100, Math.max(0, Math.round(Number(percent) || 0)));
    return runMicPowerShell(`[CppWinMic]::SetPercent(${safe})`);
}
