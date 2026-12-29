/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { openRiotFriendsModal } from "../components/RiotFriendsModal";

const ITEM_ID = "cpp-riot-sidebar-item";

function createRiotIcon(): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "20");
    svg.setAttribute("height", "20");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("cpp-riot-sidebar-icon");

    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", "M12.5 2 3 6.5l1.8 9.2 3.1.4-.6-5.7 1.3-.6 1.2 6.5 2.9.4-.4-7.4 1.3-.6 1 8.2 3 .4L21 8.2 12.5 2zM8 18.6l.6 2.1L17.4 22l-.5-2.6L8 18.6z");
    svg.appendChild(path);
    return svg;
}

function findQuestsNavItem(): { item: HTMLElement; list: HTMLElement; } | null {
    const questLink = document.querySelector<HTMLAnchorElement>('a[href="/quest-home"], a[href="/quests"]');
    if (questLink) {
        const li = questLink.closest("li") ?? questLink.closest('div[class*="channel"]');
        const list = li?.parentElement;
        if (li instanceof HTMLElement && list instanceof HTMLElement) {
            return { item: li, list };
        }
    }

    // Fallback by Turkish/English label inside DM sidebar navigation
    const links = document.querySelectorAll<HTMLAnchorElement>('nav[aria-label] a');
    for (const link of links) {
        const text = link.textContent?.trim().toLowerCase() ?? "";
        if (text === "görevler" || text === "quests") {
            const li = link.closest("li") ?? link.closest('div[class*="channel"]');
            const list = li?.parentElement;
            if (li instanceof HTMLElement && list instanceof HTMLElement) {
                return { item: li, list };
            }
        }
    }

    return null;
}

function ensureRiotSidebarItem(): void {
    const existing = document.getElementById(ITEM_ID);
    const anchor = findQuestsNavItem();
    if (!anchor) return;

    if (existing) {
        if (existing.parentElement === anchor.list && anchor.item.nextElementSibling === existing) {
            return;
        }
        existing.remove();
    }

    const li = document.createElement("li");
    li.id = ITEM_ID;
    li.className = "cpp-riot-sidebar-li";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cpp-riot-sidebar-btn";
    btn.title = "Tüm hesaplardaki çevrimiçi Riot arkadaşlarını gör";
    btn.appendChild(createRiotIcon());

    const label = document.createElement("span");
    label.className = "cpp-riot-sidebar-label";
    label.textContent = "Riot";
    btn.appendChild(label);

    btn.addEventListener("click", e => {
        e.preventDefault();
        e.stopPropagation();
        openRiotFriendsModal();
    });

    li.appendChild(btn);
    anchor.item.after(li);
}

let observer: MutationObserver | null = null;
let rafId: number | null = null;

function scheduleCheck(): void {
    if (rafId !== null) return;
    rafId = window.requestAnimationFrame(() => {
        rafId = null;
        ensureRiotSidebarItem();
    });
}

export function startRiotSidebarInjector(): void {
    stopRiotSidebarInjector();
    ensureRiotSidebarItem();
    observer = new MutationObserver(scheduleCheck);
    observer.observe(document.body, { childList: true, subtree: true });
}

export function stopRiotSidebarInjector(): void {
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
    }
    document.getElementById(ITEM_ID)?.remove();
}
