// The built package on a TV older than Tizen 8.0: which bundle it loads, that the app works on it, and that it looks the same.
// Desktop Chromium runs both bundles here; what an old engine is missing is taken away first. It is not a Samsung TV.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Browser, Page } from "playwright";
import { lowerCssSource } from "../../scripts/lower-css.ts";
import { CARD_PRESENTATION_KEY } from "../../src/contracts/v2/settings.ts";
import { registerSourceCatalogs } from "../native/support/catalogs.ts";
import { FakeCatalog } from "../native/support/fakeCatalog.ts";
import { FakePlayback } from "../native/support/fakePlayback.ts";
import { FakeSettings } from "../native/support/fakeSettings.ts";
import { afterPaint, homeDetailsRead, launchBrowser, openTv, type Tv } from "./support/tv.ts";

registerSourceCatalogs();

const BACK = 10009, KEYBOARD_DONE = 65376;
const MODERN = ["boot.js", "js/main.css", "js/main.js"];
const LEGACY = ["boot.js", "js/legacy-dom.js", "js/main-legacy.css", "js/main-legacy.js"];

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

/** Takes away what Chromium 63 does not have, before any of the package runs. */
async function ageEngine(page: Page): Promise<void> {
    await page.addInitScript(() => {
        const drop = (from: object, ...names: string[]): void => { for (const name of names) Reflect.deleteProperty(from, name); };
        drop(Object, "hasOwn", "fromEntries");
        drop(Array.prototype, "at", "flat", "flatMap", "findLast", "findLastIndex");
        drop(String.prototype, "at", "replaceAll", "matchAll");
        drop(Promise, "allSettled", "any");
        drop(Element.prototype, "replaceChildren", "toggleAttribute");
        drop(HTMLImageElement.prototype, "decode");
        drop(window, "ResizeObserver", "AbortController", "AbortSignal", "queueMicrotask", "structuredClone");
        drop(Request.prototype, "signal");
        const supports = CSS.supports.bind(CSS);
        CSS.supports = (...query: [string] | [string, string]) => !String(query[0]).startsWith("selector(") && (supports as (...each: string[]) => boolean)(...query);
        // Chromium 63 ignores the two styles and prints its default numeric date.
        const Native = Intl.DateTimeFormat;
        Object.defineProperty(Intl, "DateTimeFormat", { configurable: true, writable: true, value: new Proxy(Native, {
            construct: (target, [tag, options]: [string | undefined, Intl.DateTimeFormatOptions | undefined]) => {
                const { dateStyle: _date, timeStyle: _time, ...rest } = options ?? {};
                return new target(tag, rest);
            },
        }) });
    });
}

async function openPackage(prepare?: (page: Page) => Promise<void>): Promise<{ tv: Tv; violations: string[] }> {
    const violations: string[] = [];
    const tv = await openTv(browser, { packaged: true, prepare: async page => {
        await page.exposeFunction("reportViolation", (what: string) => { violations.push(what); });
        await page.addInitScript(() => {
            document.addEventListener("securitypolicyviolation", event => {
                (window as unknown as { reportViolation(what: string): void }).reportViolation(`${event.effectiveDirective} ${event.blockedURI}`);
            });
        });
        await prepare?.(page);
    } });
    const catalog = new FakeCatalog(), playback = new FakePlayback(tv.fake);
    for (const id of ["movie:m0001", "movie:k1"]) { catalog.fileIds.set(id, "42"); playback.items.set(id, ["42"]); }
    tv.fake.catalog = catalog;
    return { tv, violations };
}

async function signIn(tv: Tv): Promise<void> {
    await tv.page.fill("#signin-address", "silo.example.test");
    await tv.page.getByRole("button", { name: "Connect", exact: true }).click();
    await tv.page.locator('[data-screen="code"]').waitFor();
    tv.fake.approve([...tv.fake.devices.keys()].pop() ?? "");
    await tv.jump(5000);
    await tv.page.locator('[data-screen="approved"], [data-screen="notice"], [data-screen="profiles"]').first().waitFor();
    if (await tv.screen() === "approved") await tv.jump(1000);
    await tv.page.locator('[data-screen="notice"], [data-screen="profiles"]').first().waitFor();
    if (await tv.screen() === "notice") await tv.page.getByRole("button", { name: "Continue", exact: true }).click();
    await tv.page.locator('[data-focus="profile:p-owner"]').click();
    await tv.page.locator('[data-focus="ask-every-launch"]').click();
    await tv.page.locator('[data-view="home"] [data-focus="movie:m0001"]').first().waitFor();
    await homeDetailsRead(tv);
}

const bundleReads = (tv: Tv): string[] => tv.packageReads.filter(path => path === "boot.js" || path.startsWith("js/")).sort();

async function openDetails(tv: Tv): Promise<void> {
    await tv.page.locator('.browse-card:not(.skyline-continue)[data-focus="movie:m0001"]').first().click();
    await tv.page.locator('[data-focus="play"]').waitFor();
}

async function play(tv: Tv): Promise<void> {
    await tv.page.locator('[data-focus="play"]').click();
    await tv.eventually(() => tv.page.evaluate(() => window.webapis.avplay.pendingPrepares > 0), "AVPlay preparation");
    await tv.page.evaluate(() => {
        const { avplay } = window.webapis;
        avplay.finishPrepare();
        if (avplay.calls[avplay.calls.length - 1]?.startsWith("seekTo") === true) avplay.finishSeek();
    });
    await tv.eventually(() => tv.page.evaluate(() => window.webapis.avplay.state === "PLAYING"), "playback");
    await tv.page.locator(".player-overlay .player-bar").waitFor();
}

async function openSettings(tv: Tv): Promise<void> {
    await tv.page.locator('[data-focus="profiles"]').click();
    await tv.page.locator('[data-focus="settings"]').click();
    await tv.page.locator(".settings-controls .browse-button").first().waitFor();
}

test("a Tizen 8.0 TV loads only the bundle made for it", async () => {
    const { tv, violations } = await openPackage();
    try {
        await signIn(tv);
        assert.deepEqual(bundleReads(tv), MODERN);
        assert.equal(await tv.page.locator('[class*="tz-"]').count(), 0, "none of the older TVs' marks");
        assert.deepEqual(violations, []);
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("an older TV loads only the lowered bundle and signs in, opens Details and Settings, and plays", async () => {
    const { tv, violations } = await openPackage(ageEngine);
    try {
        await signIn(tv);
        assert.deepEqual(bundleReads(tv), LEGACY);
        assert.equal(await tv.page.evaluate(async () => {
            const abort = new AbortController();
            const answer = await window.fetch("index.html", { signal: abort.signal });
            abort.abort();
            return answer.text().then(() => "read", () => "ended");
        }), "ended", "a request can still time out once its headers are here");
        await openDetails(tv);
        assert.notEqual(await tv.page.locator('[class*="tz-has-"]').count(), 0, "the page script stands in for :has()");
        await play(tv);
        await tv.remote(BACK);
        await tv.remote(BACK);
        await tv.page.locator('[data-focus="play"]').waitFor();
        await tv.remote(BACK);
        await tv.page.locator('[data-view="home"]').waitFor();
        await openSettings(tv);
        await afterPaint(tv);
        assert.equal(await tv.page.evaluate(() => {
            const button = document.querySelector<HTMLElement>(".settings-signout");
            if (button === null) throw new Error("no Sign Out");
            const fresh = button.cloneNode(true) as HTMLElement;
            fresh.querySelector(".tz-bt")?.classList.remove("tz-bt");
            button.replaceWith(fresh);
            // The page script acts at once when nothing has changed for a while.
            const now = Date.now;
            Date.now = () => now() + 1000;
            fresh.focus();
            Date.now = now;
            return Promise.resolve().then(() => fresh.querySelectorAll(".tz-bt").length);
        }), 1, "text keeps its gap when focus moves in the same turn as the render");
        assert.deepEqual(violations, []);
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("an auto margin takes its gap from the last element that shows", async () => {
    const { css, domScript } = lowerCssSource(".row { display: flex; gap: 20px } .end { margin-inline-start: auto } .off { display: none }");
    const page = await browser.newPage();
    try {
        await page.setContent(`<style>${css}</style><div class="row"><i>1</i><i class="off">2</i><i class="end">3</i></div>`);
        await page.evaluate(domScript);
        assert.equal(await page.locator(".tz-ba").textContent(), "1");
    } finally { await page.close(); }
});

/**
 * Elements that do not sit where the Tizen 8.0 stylesheet puts them once the lowered one is on, in both directions.
 * Flex gap is taken away, as below Chromium 84, so the lowered sheet's margins do the spacing. So is the smallest height
 * of a flex box inside a flex column, which is nothing below Chromium 72 unless the stylesheet names one.
 */
async function moved(tv: Tv): Promise<string[]> {
    await afterPaint(tv);
    return tv.page.evaluate(async () => {
        const load = (node: HTMLLinkElement | HTMLScriptElement): Promise<void> => new Promise((done, failed) => {
            node.onload = () => done();
            node.onerror = () => failed(new Error("not loaded"));
            document.head.append(node);
        });
        if (document.querySelector('link[href="js/main-legacy.css"]') === null) {
            await load(Object.assign(document.createElement("link"), { rel: "stylesheet", href: "js/main-legacy.css" }));
            await load(Object.assign(document.createElement("script"), { src: "js/legacy-dom.js" }));
        }
        const [modern, lowered] = ["js/main.css", "js/main-legacy.css"].map(href => document.querySelector<HTMLLinkElement>(`link[href="${href}"]`)?.sheet);
        if (modern === null || modern === undefined || lowered === null || lowered === undefined) throw new Error("missing a stylesheet");
        lowered.disabled = true;
        const painted = (): Promise<void> => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done())));
        await painted();
        const all = [...document.body.querySelectorAll<HTMLElement>("*")].filter(node => !node.matches("svg *"));
        const scrolled = all.filter(node => node.scrollLeft !== 0 || node.scrollTop !== 0).map(node => [node, node.scrollLeft, node.scrollTop] as const);
        const places = (): number[][] => {
            for (const [node, left, top] of scrolled) { node.scrollLeft = left; node.scrollTop = top; }
            return all.map(node => { const box = node.getBoundingClientRect(); return [box.left, box.top, box.width, box.height]; });
        };
        // A box nothing is drawn in may differ: a wrapping row is its gap larger than its items, which are compared themselves.
        const draws = (node: Element): boolean => {
            const style = getComputedStyle(node);
            return node.matches("svg, img, canvas, input") || [...node.childNodes].some(each => each.nodeType === Node.TEXT_NODE && (each.textContent ?? "").trim() !== "")
                || style.backgroundImage !== "none" || !/^rgba\(.*, 0\)$/.test(style.backgroundColor) || style.boxShadow !== "none" || Number.parseFloat(style.borderTopWidth) > 0;
        };
        const name = (node: Element): string => `${node.tagName.toLowerCase()}${[...node.classList].filter(each => !each.startsWith("tz-")).map(each => `.${each}`).join("")}`;
        const direction = document.documentElement.getAttribute("dir"), found: string[] = [];
        for (const dir of ["ltr", "rtl"]) {
            document.documentElement.setAttribute("dir", dir);
            const expected = places();
            lowered.disabled = false;
            modern.disabled = true;
            places();
            await document.fonts.ready;
            const gapped = all.filter(node => getComputedStyle(node).display.endsWith("flex"));
            const squashed = gapped.filter(node => node.parentElement !== null && getComputedStyle(node.parentElement).display.endsWith("flex")
                && getComputedStyle(node.parentElement).flexDirection.startsWith("column") && getComputedStyle(node).minHeight === "auto");
            for (const node of gapped) node.style.setProperty("gap", "0px", "important");
            for (const node of squashed) node.style.minHeight = "0px";
            const actual = places();
            all.forEach((node, index) => {
                // An avatar's letters are sized by a variable, so they keep their parent's shape of Inter and differ by a pixel or two.
                if (!draws(node) || node.matches(".navigation-avatar-fallback")) return;
                const was = expected[index] ?? [], now = actual[index] ?? [];
                if (was.some((value, at) => Math.abs(value - (now[at] ?? NaN)) > 1)) found.push(`${dir} ${node.parentElement === null ? "" : name(node.parentElement)} > ${name(node)}: ${was.map(Math.round)} became ${now.map(Math.round)}`);
            });
            for (const node of gapped) node.style.removeProperty("gap");
            for (const node of squashed) node.style.removeProperty("min-height");
            modern.disabled = false;
            lowered.disabled = true;
        }
        if (direction === null) document.documentElement.removeAttribute("dir"); else document.documentElement.setAttribute("dir", direction);
        return found;
    });
}

test("the lowered stylesheet puts everything where Tizen 8.0's does", async () => {
    const STILL = "\n*, *::before, *::after { transition: none !important; animation: none !important; }";
    const { tv } = await openPackage();
    try {
        for (const name of ["main", "main-legacy"]) {
            const css = readFileSync(new URL(`../../dist/wgt/js/${name}.css`, import.meta.url), "utf8").replace("@supports not (appearance: none)", "@supports (appearance: none)") + STILL;
            await tv.page.route(`**/js/${name}.css`, route => route.fulfill({ contentType: "text/css", body: css }));
        }
        await tv.page.reload();
        // Compact posters make Search's rows narrower than their column.
        new FakeSettings(tv.fake).profile().set(CARD_PRESENTATION_KEY, { poster_size: "compact", caption: "title_metadata" });
        const wrong: Record<string, string[]> = {};
        const look = async (screen: string): Promise<void> => {
            const found = await moved(tv);
            if (found.length > 0) wrong[screen] = found.slice(0, 6);
        };
        await tv.page.locator("#signin-address").waitFor();
        await look("sign-in");
        await signIn(tv);
        await look("Home");
        await openSettings(tv);
        await look("Settings");
        await tv.remote(BACK);
        await tv.page.locator('[data-focus="search"]').click();
        await tv.page.fill("#browse-search", "Movie 000");
        await tv.remote(KEYBOARD_DONE);
        await tv.page.locator('.browse-grid [data-focus="movie:m0002"]').waitFor();
        await look("Search");
        await tv.remote(BACK);
        await tv.page.locator('[data-view="home"]').waitFor();
        await openDetails(tv);
        await look("Details");
        await play(tv);
        await look("player");
        await tv.page.evaluate(() => window.webapis.avplay.listener?.onstreamcompleted());
        await tv.page.locator(".player-next-up").waitFor();
        await look("finished");
        assert.deepEqual(wrong, {});
    } finally { await tv.page.context().close(); }
});
