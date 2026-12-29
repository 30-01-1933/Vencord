/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import type { RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, React, showToast, useState } from "@webpack/common";

import type { LinkedAccounts } from "../types";

export interface LinkAccountModalProps {
    modalProps: RenderModalProps;
    discordUserId: string;
    displayName: string;
    initialAccounts: LinkedAccounts;
    onSave: (userId: string, accounts: LinkedAccounts) => void;
    onRemove: (userId: string) => void;
}

export function LinkAccountModal({
    modalProps,
    discordUserId,
    displayName,
    initialAccounts,
    onSave,
    onRemove
}: LinkAccountModalProps) {
    const [steamId64, setSteamId64] = useState(initialAccounts.steamId64 ?? "");
    const [xboxQuery, setXboxQuery] = useState(initialAccounts.xboxQuery ?? "");
    const [riotId, setRiotId] = useState(initialAccounts.riotId ?? "");
    const [epicId, setEpicId] = useState(initialAccounts.epicId ?? "");

    const handleSave = () => {
        onSave(discordUserId, {
            steamId64: steamId64.trim() || undefined,
            xboxQuery: xboxQuery.trim() || undefined,
            riotId: riotId.trim() || undefined,
            epicId: epicId.trim() || undefined
        });
        showToast({ text: `${displayName} takip listesinde güncellendi.`, variant: "success" });
        modalProps.onClose();
    };

    const handleRemove = () => {
        onRemove(discordUserId);
        showToast({ text: `${displayName} takip listesinden çıkarıldı.`, variant: "default" });
        modalProps.onClose();
    };

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Cross-Platform Hesap Bağla"
            subtitle={`${displayName} (${discordUserId})`}
            actions={[
                {
                    variant: "critical-primary",
                    text: "Takipten Çıkar",
                    onClick: handleRemove
                },
                {
                    variant: "secondary",
                    text: "İptal",
                    onClick: modalProps.onClose
                },
                {
                    variant: "primary",
                    text: "Kaydet",
                    onClick: handleSave
                }
            ]}
        >
            <div className="cpp-modal-content">
                <label className="cpp-field">
                    <span className="cpp-field-label">SteamID64 veya Profil URL&apos;si</span>
                    <input
                        className="cpp-input"
                        type="text"
                        value={steamId64}
                        placeholder="76561198000000000 veya steamcommunity.com/id/kullanici"
                        onChange={e => setSteamId64(e.target.value)}
                    />
                </label>

                <label className="cpp-field">
                    <span className="cpp-field-label">Xbox Gamertag veya XUID</span>
                    <input
                        className="cpp-input"
                        type="text"
                        value={xboxQuery}
                        placeholder="Gamertag veya 25354..."
                        onChange={e => setXboxQuery(e.target.value)}
                    />
                </label>

                <label className="cpp-field">
                    <span className="cpp-field-label">Riot ID (İsim#Etiket)</span>
                    <input
                        className="cpp-input"
                        type="text"
                        value={riotId}
                        placeholder="Oyuncu#TR1"
                        onChange={e => setRiotId(e.target.value)}
                    />
                </label>

                <label className="cpp-field">
                    <span className="cpp-field-label">Epic Games Kullanıcı Adı / Account ID (Deneysel)</span>
                    <input
                        className="cpp-input"
                        type="text"
                        value={epicId}
                        placeholder="Şu an resmi açık presence API'si yoktur"
                        onChange={e => setEpicId(e.target.value)}
                    />
                </label>
            </div>
        </Modal>
    );
}

export function openLinkAccountModal(
    discordUserId: string,
    displayName: string,
    initialAccounts: LinkedAccounts,
    onSave: (userId: string, accounts: LinkedAccounts) => void,
    onRemove: (userId: string) => void
): void {
    openModal(props => (
        <LinkAccountModal
            modalProps={props}
            discordUserId={discordUserId}
            displayName={displayName}
            initialAccounts={initialAccounts}
            onSave={onSave}
            onRemove={onRemove}
        />
    ));
}
