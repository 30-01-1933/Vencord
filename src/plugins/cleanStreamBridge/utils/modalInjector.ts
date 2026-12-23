/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { Settings } from "@api/Settings";
import { PluginNative } from "@utils/types";
import { showToast } from "@webpack/common";

import type { BrowserChoice } from "../native";

const BUTTON_ID = "csb-modal-clean-browser-btn";

function getNativeHelper(): PluginNative<typeof import("../native")> | null {
    return (VencordNative?.pluginHelpers as any)?.CleanStreamBridge ?? null;
}

function isGoLivePickerDialog(dialog: Element): boolean {
    const tabs = dialog.querySelectorAll('[role="tab"]');
    if (tabs.length < 2) return false;
    const text = Array.from(tabs).map(t => t.textContent?.trim().toLowerCase() ?? "").join(" ");
    return (text.includes("uygulamalar") || text.includes("applications"))
        && (text.includes("tüm ekran") || text.includes("screens"));
}

async function handleLaunchFromModal(btn: HTMLButtonElement): Promise<void> {
    if (btn.disabled) return;
    btn.disabled = true;
    const prevText = btn.textContent;
    btn.textContent = "Başlatılıyor...";

    try {
        const native = getNativeHelper();
        if (!native?.launchCleanBrowser) {
            showToast({
                text: "Native tarayıcı modülü henüz yüklenmedi. Lütfen Discord'u tamamen kapatıp açın.",
                variant: "critical"
            });
            return;
        }
        const store = (Settings.plugins as any).CleanStreamBridge ?? {};
        const choice = (store.browserChoice ?? "auto") as BrowserChoice;
        const res = await native.launchCleanBrowser(choice);
        showToast({
            text: res.ok ? `Temiz yayın tarayıcısı başlatıldı: ${res.browserName}` : (res.error ?? "Tarayıcı başlatılamadı."),
            variant: res.ok ? "success" : "critical"
        });
    } catch (err: any) {
        showToast({
            text: err?.message ?? "Temiz tarayıcı başlatılırken hata oluştu.",
            variant: "critical"
        });
    } finally {
        btn.disabled = false;
        btn.textContent = prevText;
    }
}

function tryInjectButton(): void {
    const store = (Settings.plugins as any).CleanStreamBridge ?? {};
    if (store.showInGoLiveModal === false) {
        document.querySelectorAll(`#${BUTTON_ID}`).forEach(el => el.parentElement?.remove());
        return;
    }

    const dialogs = document.querySelectorAll('div[role="dialog"]');
    for (const dialog of dialogs) {
        if (!isGoLivePickerDialog(dialog)) continue;
        if (dialog.querySelector(`#${BUTTON_ID}`)) continue;

        const tabList = dialog.querySelector('[role="tablist"]');
        const parent = tabList?.parentElement;
        if (!parent) continue;

        const bar = document.createElement("div");
        bar.className = "csb-modal-bar";

        const btn = document.createElement("button");
        btn.id = BUTTON_ID;
        btn.type = "button";
        btn.className = "csb-modal-launch-btn";
        btn.textContent = "Temiz Yayın Tarayıcısı Başlat";
        btn.title = "Siyah ekranı önlemek için GPU birleştirme kapalı izole tarayıcı penceresi açar";
        btn.addEventListener("click", e => {
            e.stopPropagation();
            void handleLaunchFromModal(btn);
        });

        bar.appendChild(btn);
        parent.appendChild(bar);
    }
}

let observer: MutationObserver | null = null;
let rafId: number | null = null;

function scheduleInjectCheck(): void {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
        rafId = null;
        tryInjectButton();
    });
}

function nodeMightContainDialog(node: Node): boolean {
    if (node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node as Element;
    return el.getAttribute("role") === "dialog" || el.querySelector?.('[role="dialog"]') !== null;
}

export function startModalInjector(): void {
    stopModalInjector();
    tryInjectButton();

    observer = new MutationObserver(mutations => {
        for (const mutation of mutations) {
            for (const added of mutation.addedNodes) {
                if (nodeMightContainDialog(added)) {
                    scheduleInjectCheck();
                    return;
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
}

export function stopModalInjector(): void {
    if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
    }
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    document.querySelectorAll(`#${BUTTON_ID}`).forEach(el => el.parentElement?.remove());
}
