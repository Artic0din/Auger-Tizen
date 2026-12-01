// Keeps a Watch Party page's unchanged nodes across redraws, so a focused control is not rebuilt and its focus scale does not replay.

import type { View } from "./browseFocus.ts";

/** What each shown element was drawn as, so a loaded image or a line a focus listener rewrote never reads as a change. */
const drawn = new WeakMap<Element, { readonly markup: string; readonly shell: string }>();

function shellOf(element: Element): string {
    const shell = element.cloneNode(false);
    return shell instanceof Element ? shell.outerHTML : "";
}
const hasControl = (element: Element): boolean => element.matches("[data-focus]") || element.querySelector("[data-focus]") !== null;
const controlsIn = (element: Element): Element[] => [...(element.matches("[data-focus]") ? [element] : []), ...element.querySelectorAll("[data-focus]")];

type Changes = (() => void)[];

export function keepUnchangedNodes(holder: { shown: readonly HTMLElement[] }, view: View): View {
    const kept = new Map<Element, HTMLElement>();
    const changes: Changes = [];
    const content = view.content.map((node, index) => {
        const live = holder.shown[index];
        const next = live === undefined ? adopt(node) : reconcile(live, node, kept, changes);
        return next instanceof HTMLElement ? next : node;
    });
    const zones = view.zones.map(zone => ({ ...zone, items: zone.items.map(item => ({ ...item, element: kept.get(item.element) ?? item.element })) }));
    return {
        ...view, content, zones,
        // FocusHost.show reads what is focused before it calls prepare, so a focused control this draw removes still hands focus on by key or to its neighbour.
        prepare: () => { for (const change of changes) change(); holder.shown = content; view.prepare?.(); },
    };
}

function adopt(element: Element): Element {
    drawn.set(element, { markup: element.outerHTML, shell: shellOf(element) });
    // Mirrors reconcile's guard: only a part that holds controls has its children compared on the next draw.
    if (!element.matches("[data-focus]") && hasControl(element)) for (const child of element.children) adopt(child);
    return element;
}

function reconcile(live: Element, fresh: Element, kept: Map<Element, HTMLElement>, changes: Changes): Element {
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
    // A control marked data-live-action reads the room when pressed, so it can take its new text and state in place and keep focus.
    if (before !== undefined && live.matches("[data-live-action]") && fresh.matches("[data-live-action]") && live.getAttribute("data-focus") === fresh.getAttribute("data-focus")) return update(live, fresh, before.shell, markup, kept, changes);
    // Other controls and control-free parts (an image's fallback) carry listeners from their own draw, so they are kept whole or replaced, never patched.
    if (before?.shell !== shellOf(fresh) || fresh.matches("[data-focus]") || !hasControl(live) || !hasControl(fresh)) return adopt(fresh);
    reconcileChildren(live, fresh, kept, changes);
    changes.push(() => { drawn.set(live, { markup, shell: before.shell }); });
    return live;
}

/** Changes only what the two draws differ in, so state the page added since (data-pressed while Select is held) stays. */
function update(live: Element, fresh: Element, shell: string, markup: string, kept: Map<Element, HTMLElement>, changes: Changes): Element {
    const template = document.createElement("template");
    template.innerHTML = shell;
    const previous = template.content.firstElementChild;
    changes.push(() => {
        for (const { name } of Array.from(previous?.attributes ?? [])) if (!fresh.hasAttribute(name)) live.removeAttribute(name);
        for (const { name, value } of Array.from(fresh.attributes)) if (previous?.getAttribute(name) !== value) live.setAttribute(name, value);
        live.replaceChildren(...fresh.childNodes);
        drawn.set(live, { markup, shell: shellOf(fresh) });
    });
    if (live instanceof HTMLElement) kept.set(fresh, live);
    return live;
}

function reconcileChildren(live: Element, fresh: Element, kept: Map<Element, HTMLElement>, changes: Changes): void {
    const slot = (node: Node): string => node instanceof Element ? node.getAttribute("data-focus") ?? drawn.get(node)?.shell ?? shellOf(node) : `#${node.nodeType}`;
    const pool = [...live.childNodes];
    let from = 0;
    const next = [...fresh.childNodes].map(child => {
        const key = slot(child);
        const at = pool.findIndex((candidate, index) => index >= from && slot(candidate) === key);
        const match = pool[at];
        if (match === undefined) return child instanceof Element ? adopt(child) : child;
        from = at + 1;
        if (match instanceof Element && child instanceof Element) return reconcile(match, child, kept, changes);
        const text = child.textContent;
        if (match.textContent !== text) changes.push(() => { match.textContent = text; });
        return match;
    });
    changes.push(() => {
        for (const node of pool) if (!next.includes(node)) node.remove();
        // Kept nodes are already in order once the dropped ones are gone, so only new nodes move: a focused control never leaves the page.
        next.forEach((node, index) => { if (live.childNodes[index] !== node) live.insertBefore(node, live.childNodes[index] ?? null); });
    });
}
