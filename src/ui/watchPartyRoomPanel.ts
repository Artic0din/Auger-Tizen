// WatchPartyRoomPanel (silo-apple WatchPartyHubView.swift:76-103): full-screen lobby overlay opened from
// Back/Close inside synchronized Watch Party playback while the player remains mounted underneath.

import { translate } from "../i18n/translate.ts";
import { el } from "./screen.ts";
import { FocusHost } from "./browseFocus.ts";
import type { EpisodeSpoilerSettings } from "./episodeSpoilers.ts";
import { remoteKey } from "./keys.ts";
import { swallowSelect } from "./selectRelease.ts";
import { watchPartyScreen, watchPartyView } from "./watchParty.ts";
import type { WatchPartyHub } from "./watchPartyHub.ts";

export interface WatchPartyRoomPanel {
    refresh(): void;
    destroy(): void;
}

export interface WatchPartyRoomPanelOptions {
    readonly hub: WatchPartyHub;
    readonly baseUrl: string;
    readonly spoilers?: () => EpisodeSpoilerSettings;
    readonly playbackEnded: () => boolean;
    readonly onDismiss: () => void;
}

export function mountWatchPartyRoomPanel(root: HTMLElement, options: WatchPartyRoomPanelOptions): WatchPartyRoomPanel {
    const { hub, baseUrl } = options;
    const initialRoom = hub.state.room;
    const activeRoomId = initialRoom?.roomId;
    const activeSelectionRevision = initialRoom?.selectionRevision;

    if (hub.state.page.kind !== "lobby") {
        hub.show({ kind: "lobby" });
    }

    const overlay = el("div", "watch-party-panel-overlay watch-party-scene");
    overlay.setAttribute("data-screen", "watch-party-panel");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", translate("watchParty.title"));
    root.appendChild(overlay);

    const screen = watchPartyScreen(hub);
    const host = new FocusHost(overlay);
    let closed = false;
    let unsubscribe: (() => void) | undefined;
    let lastFocused: HTMLElement | undefined;
    let shown: readonly { readonly node: HTMLElement; readonly markup: string }[] = [];

    const onCaptureKey = (event: KeyboardEvent): void => {
        if (event.key === "Tab" || (remoteKey(event, overlay) === "back" && event.repeat)) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    };

    const onFocusIn = (event: FocusEvent): void => {
        if (closed || !overlay.isConnected) return;
        const target = event.target;
        if (target instanceof HTMLElement && overlay.contains(target)) {
            lastFocused = target;
            return;
        }
        const fallback = lastFocused?.isConnected === true && overlay.contains(lastFocused)
            ? lastFocused
            : overlay.querySelector<HTMLElement>("[data-focus]");
        fallback?.focus();
    };

    const cleanup = (): void => {
        if (closed) return;
        closed = true;
        unsubscribe?.();
        unsubscribe = undefined;
        window.removeEventListener("keydown", onCaptureKey, true);
        document.removeEventListener("focusin", onFocusIn, true);
        if (hub.state.room !== undefined && hub.state.page.kind !== "lobby") {
            hub.show({ kind: "lobby" });
        }
        swallowSelect();
        host.destroy();
        overlay.remove();
    };

    const dismiss = (): void => {
        if (closed) return;
        cleanup();
        options.onDismiss();
    };

    const render = (resetFocus = false): void => {
        if (closed) return;
        const room = hub.state.room;
        if (
            room === undefined
            || room.phase !== "playing"
            || room.roomId !== activeRoomId
            || room.selectionRevision !== activeSelectionRevision
        ) {
            dismiss();
            return;
        }
        const refocus = hub.takeRefocus() || resetFocus;
        const view = watchPartyView(screen, dismiss, baseUrl, options.spoilers?.(), {
            onReturnToPlayback: dismiss,
            playbackEnded: options.playbackEnded(),
        });
        // The hub notifies on every playback and room tick. A node drawn as before stays, so its focused row keeps its
        // element and focus animation; its listeners came from an identical draw, so they act on the values it shows.
        const kept = new Map<Element, HTMLElement>();
        const drawn = view.content.map((node, index) => {
            const markup = node.outerHTML;
            const previous = shown[index];
            if (previous === undefined || previous.node === node || previous.markup !== markup) return { node, markup };
            const fresh = [node, ...node.querySelectorAll("*")];
            const live = [previous.node, ...previous.node.querySelectorAll("*")];
            if (fresh.length !== live.length || fresh.some((element, at) => element.tagName !== live[at]?.tagName)) return { node, markup };
            fresh.forEach((element, at) => { const match = live[at]; if (match instanceof HTMLElement) kept.set(element, match); });
            return previous;
        });
        shown = drawn;
        const zones = view.zones.map(zone => ({ ...zone, items: zone.items.map(item => ({ ...item, element: kept.get(item.element) ?? item.element })) }));
        host.show({ ...view, content: drawn.map(({ node }) => node), zones }, refocus ? undefined : host.focused());
    };

    window.addEventListener("keydown", onCaptureKey, true);
    document.addEventListener("focusin", onFocusIn, true);
    unsubscribe = hub.subscribe(() => { render(false); });
    host.listen();
    render(true);

    return {
        refresh: () => { render(false); },
        destroy: cleanup,
    };
}
