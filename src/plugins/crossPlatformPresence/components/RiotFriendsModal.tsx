/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Paragraph } from "@components/index";
import type { RenderModalProps } from "@vencord/discord-types";
import { Modal, openModal, React, useCallback, useEffect, useState } from "@webpack/common";

import type { RiotAllOnlineFriend } from "../types";
import { getNativeHelper } from "../utils/presenceManager";

function RiotFriendsModal({ modalProps }: { modalProps: RenderModalProps; }) {
    const [loading, setLoading] = useState(true);
    const [friends, setFriends] = useState<RiotAllOnlineFriend[]>([]);
    const [warnings, setWarnings] = useState<string[]>([]);
    const [error, setError] = useState<string | null>(null);

    const loadAll = useCallback(async () => {
        const native = getNativeHelper();
        if (!native?.fetchAllRiotOnlineFriends) {
            setError("Native modül yüklenmedi. Discord'u tamamen kapatıp açın.");
            setLoading(false);
            return;
        }

        setLoading(true);
        setError(null);
        try {
            const res = await native.fetchAllRiotOnlineFriends();
            setFriends(res.friends ?? []);
            setWarnings(res.warnings ?? []);
        } catch (err) {
            setError(err instanceof Error ? err.message : "Riot arkadaş listesi alınamadı.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        // Fresh fetch every time this modal opens (no cooldown, no background polling)
        void loadAll();
    }, [loadAll]);

    return (
        <Modal
            {...modalProps}
            size="md"
            title="Riot Çevrimiçi Arkadaşlar"
            subtitle={loading ? "Tüm hesaplardan canlı veri çekiliyor..." : `${friends.length} çevrimiçi arkadaş bulundu`}
            actions={[
                {
                    text: loading ? "Yenileniyor..." : "Yenile",
                    variant: "primary",
                    disabled: loading,
                    onClick: () => {
                        void loadAll();
                    }
                },
                {
                    text: "Kapat",
                    variant: "secondary",
                    onClick: modalProps.onClose
                }
            ]}
        >
            <div className="cpp-riot-modal-body">
                {error && (
                    <div className="cpp-riot-warning-box">{error}</div>
                )}

                {warnings.length > 0 && (
                    <div className="cpp-riot-warning-box">
                        {warnings.map((w, i) => (
                            <div key={i}>{w}</div>
                        ))}
                    </div>
                )}

                {loading ? (
                    <Paragraph size="sm" className="cpp-hint">
                        Riot Client ve ekli bulut hesapların kontrol ediliyor...
                    </Paragraph>
                ) : friends.length === 0 ? (
                    <Paragraph size="sm" className="cpp-hint">
                        Şu an çevrimiçi görünen Riot arkadaşı yok. (Bulut hesap eklemek için: Ayarlar → Vencord → Plugins → CrossPlatformPresence)
                    </Paragraph>
                ) : (
                    <div className="cpp-riot-friends-list">
                        {friends.map(f => (
                            <div key={`${f.source}-${f.riotId}`} className="cpp-riot-friend-item">
                                <div className="cpp-riot-friend-main">
                                    <span className="cpp-riot-dot" />
                                    <div className="cpp-riot-friend-texts">
                                        <span className="cpp-riot-friend-id">{f.riotId}</span>
                                        <span className="cpp-riot-friend-game">{f.statusText}</span>
                                    </div>
                                </div>
                                <span className="cpp-riot-source-pill">{f.source}</span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </Modal>
    );
}

export function openRiotFriendsModal(): void {
    openModal(modalProps => <RiotFriendsModal modalProps={modalProps} />);
}
