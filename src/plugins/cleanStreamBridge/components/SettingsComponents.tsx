/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { Button, Heading, Paragraph } from "@components/index";
import { React, useEffect, useState } from "@webpack/common";

import { enumerateVideoCaptureDevices, VideoCaptureDeviceInfo } from "../utils/captureBridge";

function getPluginStore(): Record<string, any> {
    return (Settings.plugins as any).CleanStreamBridge ?? {};
}

export function VirtualDeviceSelector() {
    const store = getPluginStore();
    const [devices, setDevices] = useState<VideoCaptureDeviceInfo[]>([]);
    const [selectedId, setSelectedId] = useState<string>(() => store.selectedDeviceId ?? "");
    const [loading, setLoading] = useState(true);

    const refreshDevices = async () => {
        setLoading(true);
        const list = await enumerateVideoCaptureDevices();
        setDevices(list);
        if (!store.selectedDeviceId && list.length > 0) {
            store.selectedDeviceId = list[0].deviceId;
            setSelectedId(list[0].deviceId);
        }
        setLoading(false);
    };

    useEffect(() => {
        void refreshDevices();
    }, []);

    return (
        <div className="csb-setting-card">
            <div className="csb-setting-row">
                <div>
                    <Heading tag="h5">Sanal Capture Cihazı</Heading>
                    <Paragraph size="sm">
                        Go Live yayınına yönlendirilecek sanal kamerayı veya HDMI capture kartını seçin (OBS Virtual Camera, USB Capture vb.).
                    </Paragraph>
                </div>
                <Button size="small" variant="secondary" onClick={() => void refreshDevices()}>
                    Cihazları Yenile
                </Button>
            </div>

            {loading ? (
                <Paragraph size="sm">Video yakalama cihazları taranıyor...</Paragraph>
            ) : devices.length === 0 ? (
                <Paragraph size="sm">Video giriş cihazı bulunamadı.</Paragraph>
            ) : (
                <select
                    className="csb-select"
                    value={selectedId}
                    onChange={e => {
                        store.selectedDeviceId = e.target.value;
                        setSelectedId(e.target.value);
                    }}
                >
                    {devices.map(d => (
                        <option key={d.deviceId} value={d.deviceId}>
                            {d.label}
                        </option>
                    ))}
                </select>
            )}
        </div>
    );
}
