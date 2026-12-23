/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { execFile } from "child_process";
import { IpcMainInvokeEvent } from "electron";

export interface AudioDeviceInfo {
    id: string;
    name: string;
}

export interface SessionMuteResult {
    ok: boolean;
    matchedDevices: number;
    sessionsFound: number;
    changedCount: number;
    alreadyTargetState: boolean;
    deviceName?: string;
    error?: string;
}

export interface SessionStatusResult {
    ok: boolean;
    found: boolean;
    isMuted: boolean;
    deviceName?: string;
    error?: string;
}

const CS_SOURCE = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;

public static class SonarEchoGuardAudio {
    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator {}

    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection ppDevices);
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
        int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string pwstrId, out IMMDevice ppDevice);
    }

    [Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceCollection {
        int GetCount(out uint pcDevices);
        int Item(uint nDevice, out IMMDevice ppDevice);
    }

    [Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice {
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
        int OpenPropertyStore(int stgmAccess, out IPropertyStore ppProperties);
        int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    }

    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore {
        int GetCount(out uint cProps);
        int GetAt(uint iProp, out PropertyKey pkey);
        int GetValue(ref PropertyKey key, out PropVariant pv);
    }

    [Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionManager2 {
        int NotImpl1();
        int NotImpl2();
        int GetSessionEnumerator(out IAudioSessionEnumerator SessionEnum);
    }

    [Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionEnumerator {
        int GetCount(out int SessionCount);
        int GetSession(int SessionCount, out IAudioSessionControl2 Session);
    }

    [Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioSessionControl2 {
        int GetState(out int pRetVal);
        int GetDisplayName([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetDisplayName([MarshalAs(UnmanagedType.LPWStr)] string Value, [MarshalAs(UnmanagedType.LPStruct)] Guid EventContext);
        int GetIconPath([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int SetIconPath([MarshalAs(UnmanagedType.LPWStr)] string Value, [MarshalAs(UnmanagedType.LPStruct)] Guid EventContext);
        int GetGroupingParam(out Guid pRetVal);
        int SetGroupingParam([MarshalAs(UnmanagedType.LPStruct)] Guid Override, [MarshalAs(UnmanagedType.LPStruct)] Guid EventContext);
        int RegisterAudioSessionNotification(IntPtr NewNotifications);
        int UnregisterAudioSessionNotification(IntPtr NewNotifications);
        int GetSessionIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetSessionInstanceIdentifier([MarshalAs(UnmanagedType.LPWStr)] out string pRetVal);
        int GetProcessId(out uint pRetVal);
        int IsSystemSoundsSession();
        int SetDuckingPreference(bool optOut);
    }

    [Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface ISimpleAudioVolume {
        int SetMasterVolume(float fLevel, ref Guid EventContext);
        int GetMasterVolume(out float pfLevel);
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid EventContext);
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropertyKey {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PropVariant {
        public ushort vt;
        public ushort r1, r2, r3;
        public IntPtr p;
        public int p2;
    }

    [DllImport("ole32.dll")]
    private static extern int PropVariantClear(ref PropVariant pvar);

    private static string GetDeviceName(IMMDevice dev) {
        IPropertyStore store;
        if (dev.OpenPropertyStore(0, out store) != 0 || store == null) return "";
        PropertyKey key = new PropertyKey { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
        PropVariant pv;
        if (store.GetValue(ref key, out pv) == 0 && pv.vt == 31 && pv.p != IntPtr.Zero) {
            string name = Marshal.PtrToStringUni(pv.p);
            PropVariantClear(ref pv);
            return name ?? "";
        }
        return "";
    }

    private static bool IsDiscordSession(IAudioSessionControl2 ctrl) {
        try {
            uint pid;
            if (ctrl.GetProcessId(out pid) == 0 && pid > 0) {
                try {
                    string procName = Process.GetProcessById((int)pid).ProcessName ?? "";
                    if (procName.IndexOf("discord", StringComparison.OrdinalIgnoreCase) >= 0) return true;
                } catch {}
            }
            string sid;
            if (ctrl.GetSessionIdentifier(out sid) == 0 && sid != null && sid.IndexOf("discord", StringComparison.OrdinalIgnoreCase) >= 0) return true;
            string disp;
            if (ctrl.GetDisplayName(out disp) == 0 && disp != null && disp.IndexOf("discord", StringComparison.OrdinalIgnoreCase) >= 0) return true;
        } catch {}
        return false;
    }

    public static string ListRenderDevicesJson() {
        var items = new List<string>();
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDeviceCollection col;
        if (enumerator.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) return "[]";
        uint count;
        col.GetCount(out count);
        for (uint i = 0; i < count; i++) {
            IMMDevice dev;
            if (col.Item(i, out dev) != 0 || dev == null) continue;
            string id;
            dev.GetId(out id);
            string name = GetDeviceName(dev);
            if (!string.IsNullOrEmpty(name)) {
                string safeId = (id ?? "").Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
                string safeName = name.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
                items.Add("{\\"id\\":\\"" + safeId + "\\",\\"name\\":\\"" + safeName + "\\"}");
            }
        }
        return "[" + string.Join(",", items.ToArray()) + "]";
    }

    public static string ApplyMuteJson(string filter, bool applyChange, bool muteValue) {
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDeviceCollection col;
        if (enumerator.EnumAudioEndpoints(0, 1, out col) != 0 || col == null) {
            return "{\\"ok\\":false,\\"error\\":\\"EnumAudioEndpoints failed\\"}";
        }
        uint count;
        col.GetCount(out count);
        Guid iidMgr = typeof(IAudioSessionManager2).GUID;
        Guid emptyGuid = Guid.Empty;

        int matchedDevices = 0;
        int sessionsFound = 0;
        int changedCount = 0;
        bool anyMuted = false;
        string lastDeviceName = "";

        for (uint i = 0; i < count; i++) {
            IMMDevice dev;
            if (col.Item(i, out dev) != 0 || dev == null) continue;
            string name = GetDeviceName(dev);
            if (!string.IsNullOrEmpty(filter) && name.IndexOf(filter, StringComparison.OrdinalIgnoreCase) < 0) continue;

            matchedDevices++;
            lastDeviceName = name;

            object objMgr;
            if (dev.Activate(ref iidMgr, 23, IntPtr.Zero, out objMgr) != 0 || objMgr == null) continue;
            var mgr = (IAudioSessionManager2)objMgr;

            IAudioSessionEnumerator senum;
            if (mgr.GetSessionEnumerator(out senum) != 0 || senum == null) continue;

            int scount;
            senum.GetCount(out scount);
            for (int s = 0; s < scount; s++) {
                IAudioSessionControl2 ctrl;
                if (senum.GetSession(s, out ctrl) != 0 || ctrl == null) continue;
                if (!IsDiscordSession(ctrl)) continue;

                sessionsFound++;
                var vol = ctrl as ISimpleAudioVolume;
                if (vol == null) continue;

                bool isMuted;
                if (vol.GetMute(out isMuted) != 0) continue;
                if (isMuted) anyMuted = true;

                if (applyChange && isMuted != muteValue) {
                    if (vol.SetMute(muteValue, ref emptyGuid) == 0) {
                        changedCount++;
                        if (muteValue) anyMuted = true;
                    }
                }
            }
        }

        string safeDev = lastDeviceName.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"");
        bool alreadyTarget = sessionsFound > 0 && changedCount == 0 && (muteValue ? anyMuted : !anyMuted);
        return "{"
            + "\\"ok\\":true,"
            + "\\"matchedDevices\\":" + matchedDevices + ","
            + "\\"sessionsFound\\":" + sessionsFound + ","
            + "\\"changedCount\\":" + changedCount + ","
            + "\\"isMuted\\":" + (anyMuted ? "true" : "false") + ","
            + "\\"alreadyTargetState\\":" + (alreadyTarget ? "true" : "false") + ","
            + "\\"deviceName\\":\\"" + safeDev + "\\""
            + "}";
    }
}
`;

function runPowerShell(script: string): Promise<string> {
    return new Promise((resolve, reject) => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden", "-Command", script],
            { timeout: 12000, windowsHide: true },
            (err, stdout, stderr) => {
                if (err) {
                    reject(new Error(stderr?.trim() || err.message));
                    return;
                }
                resolve((stdout || "").trim());
            }
        );
    });
}

function escapePsSingleQuoted(value: string): string {
    return (value || "").replace(/'/g, "''");
}

function buildWrapper(command: string): string {
    return `$ErrorActionPreference='Stop'; Add-Type -Language CSharp -TypeDefinition @'\n${CS_SOURCE}\n'@; ${command}`;
}

export async function listAudioDevices(): Promise<AudioDeviceInfo[]> {
    try {
        const out = await runPowerShell(buildWrapper("[SonarEchoGuardAudio]::ListRenderDevicesJson()"));
        const parsed = JSON.parse(out || "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export async function getDiscordSessionStatus(
    _e: IpcMainInvokeEvent,
    deviceFilter: string
): Promise<SessionStatusResult> {
    try {
        const safeFilter = escapePsSingleQuoted(deviceFilter || "SteelSeries Sonar - Microphone");
        const out = await runPowerShell(
            buildWrapper(`[SonarEchoGuardAudio]::ApplyMuteJson('${safeFilter}', $false, $true)`)
        );
        const parsed = JSON.parse(out);
        if (!parsed.ok) {
            return { ok: false, found: false, isMuted: false, error: parsed.error };
        }
        return {
            ok: true,
            found: parsed.sessionsFound > 0,
            isMuted: Boolean(parsed.isMuted),
            deviceName: parsed.deviceName
        };
    } catch (err: any) {
        return { ok: false, found: false, isMuted: false, error: err?.message ?? "Durum okunamadı." };
    }
}

export async function setDiscordSessionMute(
    _e: IpcMainInvokeEvent,
    deviceFilter: string,
    mute: boolean
): Promise<SessionMuteResult> {
    try {
        const safeFilter = escapePsSingleQuoted(deviceFilter || "SteelSeries Sonar - Microphone");
        const muteArg = mute ? "$true" : "$false";
        const out = await runPowerShell(
            buildWrapper(`[SonarEchoGuardAudio]::ApplyMuteJson('${safeFilter}', $true, ${muteArg})`)
        );
        const parsed = JSON.parse(out);
        return {
            ok: Boolean(parsed.ok),
            matchedDevices: Number(parsed.matchedDevices ?? 0),
            sessionsFound: Number(parsed.sessionsFound ?? 0),
            changedCount: Number(parsed.changedCount ?? 0),
            alreadyTargetState: Boolean(parsed.alreadyTargetState),
            deviceName: parsed.deviceName,
            error: parsed.error
        };
    } catch (err: any) {
        return {
            ok: false,
            matchedDevices: 0,
            sessionsFound: 0,
            changedCount: 0,
            alreadyTargetState: false,
            error: err?.message ?? "Ses oturumu güncellenemedi."
        };
    }
}
