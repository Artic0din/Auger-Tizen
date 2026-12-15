// Performance Mode (docs/parity-decisions.md): a per-device switch kept as `auger.performanceMode` and applied as the
// root `data-performance-mode` attribute, which CSS and every TS reader follow.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { initPerformanceMode, PERFORMANCE_MODE_CHANGE, performanceMode, reducedMotion, setPerformanceMode } from "../../src/ui/performanceMode.ts";
import { MemoryPublicStorage } from "./support/keyManager.ts";

const KEY = "auger.performanceMode";
const holder = globalThis as { document?: unknown; matchMedia?: unknown };
const saved = { document: holder.document, matchMedia: holder.matchMedia };
let attributes: Set<string>;
let prefersReduced: boolean;
let changes: string[];

beforeEach(() => {
    attributes = new Set();
    prefersReduced = false;
    changes = [];
    holder.document = { dispatchEvent: (event: Event) => { changes.push(event.type); return true; }, documentElement: {
        toggleAttribute: (name: string, force: boolean) => { if (force) attributes.add(name); else attributes.delete(name); return force; },
        hasAttribute: (name: string) => attributes.has(name),
    } };
    holder.matchMedia = (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)" && prefersReduced });
});
afterEach(() => { holder.document = saved.document; holder.matchMedia = saved.matchMedia; });

test("the mode is off by default, with no stored choice or no storage at all", () => {
    initPerformanceMode(new MemoryPublicStorage());
    assert.equal(performanceMode(), false);
    initPerformanceMode(undefined);
    assert.equal(performanceMode(), false);
    assert.equal(attributes.size, 0);
});

test("a stored \"true\" turns the mode on at start", () => {
    const storage = new MemoryPublicStorage();
    storage.items.set(KEY, "true");
    initPerformanceMode(storage);
    assert.equal(performanceMode(), true);
    assert.ok(attributes.has("data-performance-mode"));
});

test("turning it on stores \"true\"; turning it off removes the key and the attribute", () => {
    const storage = new MemoryPublicStorage();
    initPerformanceMode(storage);
    setPerformanceMode(true);
    assert.equal(storage.items.get(KEY), "true");
    assert.equal(performanceMode(), true);
    setPerformanceMode(false);
    assert.equal(storage.items.has(KEY), false);
    assert.equal(performanceMode(), false);
    assert.equal(attributes.size, 0);
});

test("an unreadable store stays off, and an unwritable one still applies the choice for this run", () => {
    const storage = new MemoryPublicStorage();
    storage.items.set(KEY, "true");
    storage.failGet = true;
    initPerformanceMode(storage);
    assert.equal(performanceMode(), false);
    storage.failSet = true;
    setPerformanceMode(true);
    assert.equal(performanceMode(), true);
});

test("reduced motion holds when either the viewer's preference or the mode is on", () => {
    initPerformanceMode(undefined);
    assert.equal(reducedMotion(), false);
    prefersReduced = true;
    assert.equal(reducedMotion(), true);
    prefersReduced = false;
    setPerformanceMode(true);
    assert.equal(reducedMotion(), true);
});

test("a flip announces itself once on document; setting the same value again does not", () => {
    initPerformanceMode(new MemoryPublicStorage());
    assert.deepEqual(changes, []);
    setPerformanceMode(true);
    setPerformanceMode(true);
    setPerformanceMode(false);
    assert.deepEqual(changes, [PERFORMANCE_MODE_CHANGE, PERFORMANCE_MODE_CHANGE]);
});
