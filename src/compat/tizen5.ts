// What the Tizen 5.0-7.0 bundle (Chromium 63 and up) needs before the app runs. Only src/mainLegacy.ts imports this,
// so Tizen 8.0 and later never load it. Each is skipped on an engine that already has what it adds.
import "core-js/actual/global-this.js";
import "core-js/actual/array/at.js";
import "core-js/actual/array/flat.js";
import "core-js/actual/array/flat-map.js";
// V8 before 7.0 does not keep the order of equal items in longer lists.
import "core-js/actual/array/sort.js";
import "core-js/actual/object/from-entries.js";
import "core-js/actual/object/has-own.js";
import "core-js/actual/string/match-all.js";
import "core-js/actual/string/replace-all.js";
import "core-js/actual/string/trim-end.js";
import "core-js/actual/string/trim-start.js";
import "core-js/actual/promise/all-settled.js";
import "core-js/actual/queue-microtask.js";
import "abortcontroller-polyfill/dist/polyfill-patch-fetch.js";
import "@formatjs/intl-locale/polyfill.js";
import { holdScroll } from "../ui/inlineAxis.ts";

/** The styles src/ asks for: medium and long dates, short times. */
function writtenOut(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions {
    const { dateStyle, timeStyle, hourCycle, ...rest } = options;
    return {
        ...(dateStyle === undefined ? {} : { year: "numeric", month: dateStyle === "long" ? "long" : "short", day: "numeric" }),
        ...(timeStyle === undefined ? {} : { hour: "2-digit", minute: "2-digit" }),
        ...(hourCycle === undefined ? {} : { hour12: hourCycle === "h11" || hourCycle === "h12" }),
        ...rest,
    };
}

/** Chromium before 76 ignores `dateStyle`, `timeStyle` and `hourCycle` without an error, so a time prints as a date. */
export function installDateTimeStyleShim(intl: { DateTimeFormat: Intl.DateTimeFormatConstructor }): boolean {
    const Native = intl.DateTimeFormat;
    if (new Native("en", { timeStyle: "short", timeZone: "UTC" }).format(0).includes(":")) return false;
    const Shim = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
        return new Native(locales, options === undefined ? undefined : writtenOut(options));
    };
    Shim.prototype = Native.prototype;
    Shim.supportedLocalesOf = Native.supportedLocalesOf.bind(Native);
    intl.DateTimeFormat = Shim as unknown as Intl.DateTimeFormatConstructor;
    return true;
}

interface NumberFormatHost { format(value: number): string; formatToParts?: (value: number) => Intl.NumberFormatPart[] }

/** shortcut: grouping marks stay inside the integer part; split them when a caller reads them. */
export function installNumberFormatPartsShim(proto: NumberFormatHost): boolean {
    if (typeof proto.formatToParts === "function") return false;
    proto.formatToParts = function (this: NumberFormatHost, value: number): Intl.NumberFormatPart[] {
        const text = this.format(value);
        const decimal = /^\p{Nd}+(\P{Nd}+)\p{Nd}+$/u.exec(this.format(1.1))?.[1];
        const at = decimal === undefined ? -1 : text.lastIndexOf(decimal);
        if (decimal === undefined || at < 0) return [{ type: "integer", value: text }];
        return [{ type: "integer", value: text.slice(0, at) }, { type: "decimal", value: decimal }, { type: "fraction", value: text.slice(at + decimal.length) }];
    };
    return true;
}

interface ResizeHost extends Pick<EventTarget, "addEventListener" | "removeEventListener"> {
    ResizeObserver?: typeof ResizeObserver | undefined;
    readonly document: { readonly fonts?: Pick<EventTarget, "addEventListener" | "removeEventListener"> };
}

/** shortcut: reports on first sight, when fonts land and when the window resizes; it does not measure each element. The one user, the accounts list, needs no more. */
export function installResizeObserverShim(scope: ResizeHost): boolean {
    if (scope.ResizeObserver !== undefined) return false;
    class Shim {
        private readonly report: () => void;
        private pending: ReturnType<typeof setTimeout> | undefined;
        private watching = false;
        constructor(callback: ResizeObserverCallback) {
            this.report = () => callback([], this as unknown as ResizeObserver);
        }
        observe(): void {
            this.pending ??= setTimeout(() => { this.pending = undefined; this.report(); }, 0);
            if (this.watching) return;
            this.watching = true;
            scope.document.fonts?.addEventListener("loadingdone", this.report);
            scope.addEventListener("resize", this.report);
        }
        disconnect(): void {
            clearTimeout(this.pending);
            this.pending = undefined;
            this.watching = false;
            scope.document.fonts?.removeEventListener("loadingdone", this.report);
            scope.removeEventListener("resize", this.report);
        }
    }
    scope.ResizeObserver = Shim as unknown as typeof ResizeObserver;
    return true;
}

/** Chromium 66 to 102 have an AbortSignal without these; below 66 the polyfill above brings its own. */
export function installAbortSignalShim(signal: typeof AbortSignal | undefined, Controller: typeof AbortController): boolean {
    if (signal === undefined || (typeof signal.prototype.throwIfAborted === "function" && typeof signal.timeout === "function")) return false;
    signal.prototype.throwIfAborted ??= function (this: AbortSignal): void {
        if (this.aborted) throw new DOMException("The operation was aborted", "AbortError");
    };
    signal.timeout ??= (milliseconds: number): AbortSignal => {
        const controller = new Controller();
        setTimeout(() => controller.abort(), milliseconds);
        return controller.signal;
    };
    return true;
}

/** The abort polyfill stops listening once an answer's headers arrive, so a body that stalls would never time out. This ends it, and its download. */
export function installBodyAbortShim(scope: { fetch: typeof fetch }): void {
    const load = scope.fetch;
    scope.fetch = async (input, init) => {
        const signal = init?.signal; // Read first: the polyfill deletes it.
        const answer = await load(input, init);
        if (!signal || answer.body === null || [204, 205, 304].includes(answer.status)) return answer;
        const reader = answer.body.getReader();
        let ended = false, release = (): void => undefined;
        const end = (): void => { ended = true; release(); };
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                const stop = (): void => {
                    end();
                    controller.error(new DOMException("The operation was aborted", "AbortError"));
                    void reader.cancel().catch(() => undefined);
                };
                signal.addEventListener("abort", stop, { once: true });
                release = () => signal.removeEventListener("abort", stop);
                if (signal.aborted) stop();
            },
            async pull(controller) {
                const part = await reader.read().catch((reason: unknown) => { end(); throw reason; });
                if (ended) return;
                if (!part.done) { controller.enqueue(part.value); return; }
                end();
                controller.close();
            },
            cancel(reason) { end(); return reader.cancel(reason); },
        }, { highWaterMark: 0 });
        return new Response(body, answer);
    };
}

interface DomHost {
    readonly document: { readonly activeElement: unknown };
    readonly Element: { readonly prototype: object };
    readonly Document: { readonly prototype: object };
    readonly DocumentFragment: { readonly prototype: object };
    readonly HTMLElement: { readonly prototype: object };
    readonly HTMLImageElement: { readonly prototype: object };
}

function add(prototype: object, name: string, value: unknown): void {
    if (!(name in prototype)) Object.defineProperty(prototype, name, { configurable: true, writable: true, value });
}

export function installDomShims(scope: DomHost): void {
    for (const { prototype } of [scope.Element, scope.Document, scope.DocumentFragment]) {
        add(prototype, "replaceChildren", function (this: Element, ...nodes: (Node | string)[]): void {
            while (this.firstChild !== null) this.removeChild(this.firstChild);
            this.append(...nodes);
        });
    }
    add(scope.Element.prototype, "toggleAttribute", function (this: Element, name: string, force = !this.hasAttribute(name)): boolean {
        if (!force) this.removeAttribute(name);
        else if (!this.hasAttribute(name)) this.setAttribute(name, "");
        return force;
    });
    add(scope.HTMLImageElement.prototype, "decode", function (this: HTMLImageElement): Promise<void> {
        return new Promise((resolve, reject) => {
            const broken = (): void => reject(new DOMException("The source image cannot be decoded", "EncodingError"));
            if (this.complete) { if (this.naturalWidth > 0) resolve(); else broken(); return; }
            this.addEventListener("load", () => resolve(), { once: true });
            this.addEventListener("error", broken, { once: true });
        });
    });
    installInert(scope);
}

interface FocusHost extends Pick<EventTarget, "addEventListener" | "removeEventListener"> {
    readonly HTMLElement: { readonly prototype: object };
    readonly document: { createElement(name: string): HTMLElement };
}

/** Chromium 63 scrolls to whatever takes focus even when asked not to. */
export function installFocusScrollShim(scope: FocusHost): boolean {
    let asked = false;
    scope.document.createElement("div").focus({ get preventScroll() { asked = true; return true; } });
    if (asked) return false;
    const prototype = scope.HTMLElement.prototype as HTMLElement, focus = prototype.focus;
    prototype.focus = function (this: HTMLElement, options?: FocusOptions): void {
        if (options?.preventScroll !== true) { focus.call(this, options); return; }
        const putBack = holdScroll(this);
        let restored = false;
        const restore = (): void => { restored = true; putBack(); };
        // The engine scrolls before it tells anyone, so this runs ahead of the app's own focus handlers, which may scroll on purpose.
        scope.addEventListener("focus", restore, { capture: true, once: true });
        focus.call(this, options);
        scope.removeEventListener("focus", restore, { capture: true });
        if (!restored) restore();
    };
    return true;
}

/**
 * Before Chromium 86 a right-to-left scroller's `scrollLeft` counts down to 0 at its far end. The standard, and src/, has 0 at its
 * start and runs negative from there.
 */
export function installRightToLeftScrollShim(scope: { readonly document: Document; readonly Element: typeof Element }): boolean {
    const prototype = scope.Element.prototype, native = Object.getOwnPropertyDescriptor(prototype, "scrollLeft");
    const get = native?.get, set = native?.set;
    if (get === undefined || set === undefined) return false;
    const probe = scope.document.createElement("div");
    probe.style.cssText = "position: fixed; width: 1px; height: 1px; overflow: hidden; direction: rtl";
    probe.appendChild(scope.document.createElement("div")).style.cssText = "width: 9px; height: 1px";
    scope.document.body.appendChild(probe);
    const fromFarEnd = get.call(probe) > 0;
    probe.remove();
    if (!fromFarEnd) return false;
    const start = (node: Element): number => getComputedStyle(node).direction === "rtl" ? node.scrollWidth - node.clientWidth : 0;
    Object.defineProperty(prototype, "scrollLeft", {
        ...native,
        get(this: Element) { return get.call(this) - start(this); },
        set(this: Element, left: number) { set.call(this, left + start(this)); },
    });
    return true;
}

/** Chromium 63 has no OffscreenCanvas, which Performance Mode shrinks artwork with. A canvas on no page does the same there. */
export function installOffscreenCanvasShim(scope: { readonly document: Document; OffscreenCanvas?: unknown }): boolean {
    if (scope.OffscreenCanvas !== undefined) return false;
    scope.OffscreenCanvas = function (width: number, height: number) {
        const canvas = scope.document.createElement("canvas");
        return Object.assign(canvas, { width, height, convertToBlob: (options: ImageEncodeOptions = {}) => new Promise<Blob>((resolve, reject) => {
            canvas.toBlob(blob => { if (blob === null) reject(new Error("Canvas not encoded")); else resolve(blob); }, options.type, options.quality);
        }) });
    };
    return true;
}

/** Chromium before 102 has no `inert`: a page behind a dialog would keep the remote's focus. */
function installInert(scope: DomHost): void {
    const prototype = scope.HTMLElement.prototype as HTMLElement;
    if (Reflect.has(prototype, "inert")) return;
    const focus = prototype.focus;
    prototype.focus = function (this: HTMLElement, options?: FocusOptions): void {
        if (this.closest("[inert]") === null) focus.call(this, options);
    };
    Object.defineProperty(prototype, "inert", {
        configurable: true,
        get(this: HTMLElement): boolean { return this.hasAttribute("inert"); },
        set(this: HTMLElement, value: boolean) {
            if (!value) { this.removeAttribute("inert"); return; }
            this.setAttribute("inert", "");
            const active = scope.document.activeElement as HTMLElement | null;
            if (active !== null && this.contains(active)) active.blur();
        },
    });
}

installDateTimeStyleShim(Intl);
installNumberFormatPartsShim(Intl.NumberFormat.prototype);
installAbortSignalShim(AbortSignal, AbortController);
if (typeof window !== "undefined") {
    // Chromium 66 brought abortable requests, and with them this property.
    if (!("signal" in Request.prototype)) installBodyAbortShim(window);
    installResizeObserverShim(window);
    installFocusScrollShim(window);
    installRightToLeftScrollShim(window);
    installOffscreenCanvasShim(window);
    installDomShims(window);
}
