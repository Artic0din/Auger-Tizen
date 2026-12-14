// Built-ins that Tizen 5.0 (Chromium 63) lacks. Imported first by main.ts, before any module that uses them.
// Syntax is lowered by esbuild; regular expressions and catalog files are handled in scripts/.
import "core-js/actual/global-this";
import "core-js/actual/array/at";
import "core-js/actual/array/flat";
import "core-js/actual/array/flat-map";
import "core-js/actual/object/from-entries";
import "core-js/actual/object/has-own";
import "core-js/actual/string/match-all";
import "core-js/actual/string/replace-all";
import "core-js/actual/string/trim-end";
import "core-js/actual/promise/all-settled";
import "core-js/actual/queue-microtask";
// Adds AbortController and makes fetch reject on abort.
import "abortcontroller-polyfill/dist/polyfill-patch-fetch";
import "@formatjs/intl-locale/polyfill.js";

type Patchable = { prototype: Record<string, unknown> };
const scope = window as unknown as {
    ResizeObserver?: unknown;
    AbortSignal?: Patchable;
    Element: Patchable;
    Document: Patchable;
    DocumentFragment: Patchable;
};
// The app's one observer only refreshes scroll chevrons, which also update on scroll: reporting once is enough.
if (typeof scope.ResizeObserver !== "function") {
    scope.ResizeObserver = class {
        private callback: () => void;
        constructor(callback: () => void) { this.callback = callback; }
        observe(): void { window.setTimeout(this.callback, 0); }
        unobserve(): void {}
        disconnect(): void {}
    };
}

if (typeof scope.AbortSignal?.prototype.throwIfAborted !== "function" && scope.AbortSignal !== undefined) {
    scope.AbortSignal.prototype.throwIfAborted = function (this: AbortSignal) {
        if (!this.aborted) return;
        const error = new Error("Aborted");
        error.name = "AbortError";
        throw error;
    };
}

for (const type of [scope.Element, scope.Document, scope.DocumentFragment]) {
    const proto = type.prototype;
    if (typeof proto.replaceChildren === "function") continue;
    proto.replaceChildren = function (this: ParentNode & Node, ...nodes: (Node | string)[]) {
        while (this.lastChild) this.removeChild(this.lastChild);
        if (nodes.length > 0) this.append(...nodes);
    };
}

if (typeof scope.Element.prototype.toggleAttribute !== "function") {
    scope.Element.prototype.toggleAttribute = function (this: Element, name: string, force?: boolean) {
        const on = force === undefined ? !this.hasAttribute(name) : force;
        if (on) { if (!this.hasAttribute(name)) this.setAttribute(name, ""); }
        else this.removeAttribute(name);
        return on;
    };
}

// The app's one use reads the decimal separator from formatting 1.1 (localizeNumerals), so only that case is filled in.
const numberFormat = Intl.NumberFormat.prototype as unknown as { formatToParts?: unknown };
if (typeof numberFormat.formatToParts !== "function") {
    numberFormat.formatToParts = function (this: Intl.NumberFormat, value: number) {
        const one = this.format(1);
        const separator = this.format(value).split(one).join("");
        return [{ type: "integer", value: one }, { type: "decimal", value: separator }, { type: "fraction", value: one }];
    };
}

// Without decode() the artwork is never marked loaded and stays hidden. This waits for the load only, not the decode.
const imagePrototype = window.HTMLImageElement.prototype as unknown as { decode?: unknown };
if (typeof imagePrototype.decode !== "function") {
    imagePrototype.decode = function (this: HTMLImageElement): Promise<void> {
        if (this.complete) return Promise.resolve();
        return new Promise((resolve, reject) => {
            this.addEventListener("load", () => resolve(), { once: true });
            this.addEventListener("error", () => reject(new Error("Image failed to load")), { once: true });
        });
    };
}
