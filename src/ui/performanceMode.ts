// Performance Mode: a Tizen-only, per-device switch for slower TVs (docs/parity-decisions.md). The root attribute is the
// live answer, so CSS and every TS reader follow a toggle at once without a reload.
import type { PublicStorage } from "../session/deviceIdentity.ts";

const KEY = "auger.performanceMode";
const ATTRIBUTE = "data-performance-mode";
let store: PublicStorage | undefined;

function apply(on: boolean): void {
    document.documentElement.toggleAttribute(ATTRIBUTE, on);
}

/** Reads the stored choice and applies it; an unreadable store leaves the mode off. */
export function initPerformanceMode(storage: PublicStorage | undefined): void {
    store = storage;
    let on = false;
    try { on = storage?.getItem(KEY) === "true"; } catch { /* Unreadable storage keeps the default. */ }
    apply(on);
}

export function setPerformanceMode(on: boolean): void {
    try {
        if (on) store?.setItem(KEY, "true");
        else store?.removeItem(KEY);
    } catch { /* An unwritable store still applies the choice for this run. */ }
    apply(on);
}

export function performanceMode(): boolean {
    return typeof document !== "undefined" && document.documentElement.hasAttribute(ATTRIBUTE);
}

/** The viewer's reduced-motion preference, or Performance Mode. */
export function reducedMotion(): boolean {
    return performanceMode() || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}
