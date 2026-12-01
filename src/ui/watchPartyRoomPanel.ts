// WatchPartyRoomPanel (silo-apple WatchPartyHubView.swift:76-103): full-screen lobby overlay opened from
// Back/Close inside synchronized Watch Party playback while the player remains mounted underneath.

import { translate } from "../i18n/translate.ts";
import { el } from "./screen.ts";
import { FocusHost, type View } from "./browseFocus.ts";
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
    let shown: readonly HTMLElement[] = [];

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
        const next = keepUnchangedNodes(shown, watchPartyView(screen, dismiss, baseUrl, options.spoilers?.(), {
            onReturnToPlayback: dismiss,
            playbackEnded: options.playbackEnded(),
        }));
        shown = next.view.content;
        host.show(next.view, refocus ? undefined : host.focused());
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

/** What each shown element was drawn as, so a loaded image or a line a focus listener rewrote never reads as a change. */
const drawn = new WeakMap<Element, { readonly markup: string; readonly shell: string }>();

function shellOf(element: Element): string {
    const shell = element.cloneNode(false);
    return shell instanceof Element ? shell.outerHTML : "";
}
const hasControl = (element: Element): boolean => element.matches("[data-focus]") || element.querySelector("[data-focus]") !== null;
const controlsIn = (element: Element): Element[] => [...(element.matches("[data-focus]") ? [element] : []), ...element.querySelectorAll("[data-focus]")];

function keepUnchangedNodes(shown: readonly HTMLElement[], view: View): { readonly view: View } {
    const kept = new Map<Element, HTMLElement>();
    const content = view.content.map((node, index) => {
        const live = shown[index];
        const next = live === undefined ? adopt(node) : reconcile(live, node, kept);
        return next instanceof HTMLElement ? next : node;
    });
    const zones = view.zones.map(zone => ({ ...zone, items: zone.items.map(item => ({ ...item, element: kept.get(item.element) ?? item.element })) }));
    return { view: { ...view, content, zones } };
}

function adopt(element: Element): Element {
    drawn.set(element, { markup: element.outerHTML, shell: shellOf(element) });
    // Only parts that hold controls are reconciled below their own level, so only their children are compared later.
    if (!element.matches("[data-focus]") && hasControl(element)) for (const child of element.children) adopt(child);
    return element;
}

/** Keeps what was drawn the same and reconciles a changed part that holds controls in place, so its unchanged controls stay put. */
function reconcile(live: Element, fresh: Element, kept: Map<Element, HTMLElement>): Element {
    if (live === fresh) return live;
    const before = drawn.get(live);
    const markup = fresh.outerHTML;
    if (before?.markup === markup) {
        const liveControls = controlsIn(live);
        const freshControls = controlsIn(fresh);
        if (liveControls.length === freshControls.length && freshControls.every((control, at) => control.getAttribute("data-focus") === liveControls[at]?.getAttribute("data-focus"))) {
            freshControls.forEach((control, at) => { const match = liveControls[at]; if (match instanceof HTMLElement) kept.set(control, match); });
            return live;
        }
    }
    // A control keeps the listeners of the draw it came from, and so may a part without controls (an image's fallback),
    // so either is kept whole or replaced.
    if (before?.shell !== shellOf(fresh) || fresh.matches("[data-focus]") || !hasControl(live) || !hasControl(fresh)) return adopt(fresh);
    reconcileChildren(live, fresh, kept);
    drawn.set(live, { markup, shell: before.shell });
    return live;
}

function reconcileChildren(live: Element, fresh: Element, kept: Map<Element, HTMLElement>): void {
    const slot = (node: Node): string => node instanceof Element ? node.getAttribute("data-focus") ?? drawn.get(node)?.shell ?? shellOf(node) : `#${node.nodeType}`;
    const pool = [...live.childNodes];
    let from = 0;
    const next = [...fresh.childNodes].map(child => {
        const key = slot(child);
        const at = pool.findIndex((candidate, index) => index >= from && slot(candidate) === key);
        const match = pool[at];
        if (match === undefined) return child instanceof Element ? adopt(child) : child;
        from = at + 1;
        if (match instanceof Element && child instanceof Element) return reconcile(match, child, kept);
        if (match.textContent !== child.textContent) match.textContent = child.textContent;
        return match;
    });
    for (const node of pool) if (!next.includes(node)) node.remove();
    // Kept nodes are already in order once the dropped ones are gone, so only new nodes move: a focused control never leaves the page.
    next.forEach((node, index) => { if (live.childNodes[index] !== node) live.insertBefore(node, live.childNodes[index] ?? null); });
}
