import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser, CDPSession } from "playwright";
import { FakeCatalog } from "../native/support/fakeCatalog.ts";
import { FakeSettings } from "../native/support/fakeSettings.ts";
import { PRIMARY_MENU_KEY } from "../../src/contracts/v2/navigation.ts";
import { HIDDEN_KEY } from "../../src/contracts/v2/settings.ts";
import { afterPaint, homeDetailsRead, launchBrowser, openTv, pauseTvClock, type Tv } from "./support/tv.ts";

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

interface PerfMetrics {
    readonly layouts: number;
    readonly styleRecalcs: number;
    readonly layoutMs: number;
    readonly scriptMs: number;
}

async function readMetrics(cdp: CDPSession): Promise<PerfMetrics> {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const byName = new Map(metrics.map((metric) => [metric.name, metric.value]));
    return {
        layouts: byName.get("LayoutCount") ?? 0,
        styleRecalcs: byName.get("RecalcStyleCount") ?? 0,
        layoutMs: (byName.get("LayoutDuration") ?? 0) * 1000,
        scriptMs: (byName.get("ScriptDuration") ?? 0) * 1000,
    };
}

function delta(beforeMetrics: PerfMetrics, afterMetrics: PerfMetrics): PerfMetrics {
    return {
        layouts: afterMetrics.layouts - beforeMetrics.layouts,
        styleRecalcs: afterMetrics.styleRecalcs - beforeMetrics.styleRecalcs,
        layoutMs: Math.round((afterMetrics.layoutMs - beforeMetrics.layoutMs) * 10) / 10,
        scriptMs: Math.round((afterMetrics.scriptMs - beforeMetrics.scriptMs) * 10) / 10,
    };
}

function percentile(samples: readonly number[], p: number): number {
    if (samples.length === 0) return 0;
    const sorted = [...samples].sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Math.round((sorted[index] ?? 0) * 10) / 10;
}

async function mountHome(tv: Tv, wideRow = false): Promise<void> {
    const catalog = new FakeCatalog();
    if (wideRow) {
        const owner = catalog.households.get("p-owner");
        if (owner !== undefined) {
            const movieIds = [...catalog.titles.keys()].filter(id => id.startsWith("movie:")).slice(0, 16);
            owner.sections = [{ id: "recently_added", title: "Recently Added", items: movieIds }, ...owner.sections];
        }
    }
    tv.fake.catalog = catalog;
    const settings = new FakeSettings(tv.fake);
    settings.profile().set(PRIMARY_MENU_KEY, null);
    settings.profile().set(HIDDEN_KEY, catalog.households.get("p-owner")?.hidden ?? null);
    await tv.page.evaluate(() => window.browseHarness.connect());
    await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
    tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
    await tv.jump(5000);
    await tv.eventually(() => tv.page.evaluate(() => window.browseHarness.loginPhase === "signed_in"), "signed in");
    await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner"));
    await tv.page.evaluate(() => window.browseHarness.mount(false));
    await tv.page.locator('.browse[data-view="home"] .browse-card').first().waitFor();
    await homeDetailsRead(tv);
}

test("top-bar tab sweep stays within TV layout/recalc budget without mutating closed panel DOM (#846, #960)", async () => {
    const tv = await openTv(browser, { app: "browse" });
    try {
        await mountHome(tv);
        const cdp = await tv.page.context().newCDPSession(tv.page);
        await cdp.send("Performance.enable");
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

        await tv.page.locator('[data-focus="home"]').focus();
        await afterPaint(tv);

        // Observe mutations on the closed selector/scrim during pure tab sweeps (no panel opened).
        await tv.page.evaluate(() => {
            const state = { selectorMutations: 0, scrimMutations: 0 };
            (window as unknown as { __perfObserverState?: typeof state }).__perfObserverState = state;
            const selector = document.querySelector(".skyline-selector");
            const scrim = document.querySelector(".skyline-dropdown-scrim");
            const obs = new MutationObserver((records) => {
                for (const record of records) {
                    if (record.target === selector) state.selectorMutations++;
                    if (record.target === scrim) state.scrimMutations++;
                }
            });
            if (selector) obs.observe(selector, { attributes: true, childList: true });
            if (scrim) obs.observe(scrim, { attributes: true, childList: true });
            (window as unknown as { __perfObserver?: MutationObserver }).__perfObserver = obs;
        });

        const requestsBefore = tv.fake.requests.length;
        const startMetrics = await readMetrics(cdp);
        const frameTimes: number[] = [];

        // Sweep right across tabs then back left (20 key presses, faster than 250ms dwell so no panel opens).
        const visitedTabs = new Set<string>();
        const sequence = [39, 39, 39, 39, 39, 37, 37, 37, 37, 37, 39, 39, 39, 39, 39, 37, 37, 37, 37, 37];
        for (const keyCode of sequence) {
            const t0 = performance.now();
            await tv.remote(keyCode);
            await tv.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
            frameTimes.push(performance.now() - t0);
            const current = await tv.focused();
            if (current !== null) visitedTabs.add(current);
        }

        const endMetrics = await readMetrics(cdp);
        const diff = delta(startMetrics, endMetrics);
        const mutations = await tv.page.evaluate(() => {
            const win = window as unknown as { __perfObserver?: MutationObserver; __perfObserverState?: { selectorMutations: number; scrimMutations: number } };
            win.__perfObserver?.disconnect();
            return win.__perfObserverState ?? { selectorMutations: 0, scrimMutations: 0 };
        });

        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        console.log(
            `[perf-budget] top-bar sweep (20 keys, 6x CPU): layouts=${diff.layouts} recalcs=${diff.styleRecalcs} `
            + `layoutMs=${diff.layoutMs} scriptMs=${diff.scriptMs} `
            + `p50=${percentile(frameTimes, 50)}ms p95=${percentile(frameTimes, 95)}ms `
            + `closedPanelMutations=${mutations.selectorMutations + mutations.scrimMutations}`,
        );

        assert.ok(visitedTabs.size >= 4, `expected top-bar sweep to traverse >= 4 distinct tabs, visited ${[...visitedTabs].join(",")}`);
        assert.equal(tv.fake.requests.length, requestsBefore, "top-bar sweep must send zero network requests");
        // Budget gates: moving across tabs while no dropdown is open must not churn the closed selector/scrim DOM or trigger extra layouts.
        assert.equal(mutations.selectorMutations + mutations.scrimMutations, 0, "closed dropdown panel must not mutate on tab focus moves");
        assert.ok(diff.layouts <= 20, `expected <= 20 layouts across 20 top-bar moves, got ${diff.layouts}`);
        assert.ok(diff.styleRecalcs <= 85, `expected <= 85 style recalcs across 20 top-bar moves (including focus transitions), got ${diff.styleRecalcs}`);
    } finally {
        await tv.page.context().close();
    }
});

test("top-bar dropdown open/close cycle avoids duplicate blur/layout thrash (#846, #960)", async () => {
    const tv = await openTv(browser, { app: "browse" });
    try {
        await mountHome(tv);
        const cdp = await tv.page.context().newCDPSession(tv.page);
        await cdp.send("Performance.enable");
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

        await tv.page.locator('[data-focus="home"]').focus();
        await afterPaint(tv);
        await pauseTvClock(tv);

        const startMetrics = await readMetrics(cdp);
        const openTimes: number[] = [];

        // Open and close dropdowns across Movies -> Series -> For You -> Movies -> Series (5 full cycles).
        const tabs = [
            { key: "movies", kind: "library", labelPart: /movies/i },
            { key: "series", kind: "library", labelPart: /series|shows/i },
            { key: "for_you", kind: "for_you", labelPart: /for you/i },
            { key: "movies", kind: "library", labelPart: /movies/i },
            { key: "series", kind: "library", labelPart: /series|shows/i },
        ] as const;
        for (const tab of tabs) {
            await tv.page.locator(`[data-focus="${tab.key}"]`).focus();
            const t0 = performance.now();
            await tv.jump(250);
            await tv.jump(16);
            openTimes.push(performance.now() - t0);
            const panel = tv.page.locator(".skyline-selector:not(.skyline-flyout)");
            assert.equal(await panel.isVisible(), true, `dropdown opened for ${tab.key}`);
            assert.equal(await tv.page.locator(`[data-focus="${tab.key}"]`).getAttribute("aria-expanded"), "true", `anchor ${tab.key} marked expanded`);
            assert.equal(await panel.getAttribute("data-menu-kind"), tab.kind, `panel kind matches ${tab.key}`);
            assert.match(await panel.getAttribute("aria-label") ?? "", tab.labelPart, `panel label matches ${tab.key}`);
        }
        await tv.page.locator('[data-focus="home"]').focus();
        await tv.jump(16);
        const leavingBackdrop = await tv.page.evaluate(() => {
            const ghost = document.querySelector<HTMLElement>(".skyline-leaving > .skyline-selector-leaving");
            return ghost ? getComputedStyle(ghost).backdropFilter : null;
        });
        await tv.jump(16);

        const endMetrics = await readMetrics(cdp);
        const diff = delta(startMetrics, endMetrics);

        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        console.log(
            `[perf-budget] top-bar dropdown (5 open/close cycles, 6x CPU): layouts=${diff.layouts} recalcs=${diff.styleRecalcs} `
            + `layoutMs=${diff.layoutMs} scriptMs=${diff.scriptMs} `
            + `p50=${percentile(openTimes, 50)}ms p95=${percentile(openTimes, 95)}ms leavingBackdrop=${leavingBackdrop ?? "missing"}`,
        );

        assert.notEqual(leavingBackdrop, null, "closing dropdown must produce a leaving ghost copy so backdrop-filter check is non-vacuous");
        assert.equal(leavingBackdrop, "none", "leaving dropdown ghost must not duplicate GPU backdrop-filter blur while next panel opens");
        assert.ok(diff.layouts <= 28, `expected <= 28 layouts across 5 dropdown cycles, got ${diff.layouts}`);
        assert.ok(diff.styleRecalcs <= 75, `expected <= 75 style recalcs across 5 dropdown cycles, got ${diff.styleRecalcs}`);
    } finally {
        await tv.page.context().close();
    }
});

test("Home horizontal row scroll stays within TV layout/recalc budget (#846)", async () => {
    const tv = await openTv(browser, { app: "browse" });
    try {
        await mountHome(tv, true);
        const cdp = await tv.page.context().newCDPSession(tv.page);
        await cdp.send("Performance.enable");
        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });

        const firstCard = tv.page.locator('.browse[data-view="home"] .browse-row').first().locator(".browse-card").first();
        await firstCard.focus();
        await afterPaint(tv);

        const startMetrics = await readMetrics(cdp);
        const frameTimes: number[] = [];
        const visitedCards = new Set<string>();
        let maxScrollLeft = 0;

        // Move right 10 cards and back left 6 cards (16 sideways steps).
        for (let i = 0; i < 10; i++) {
            const t0 = performance.now();
            await tv.remote(39);
            await tv.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
            frameTimes.push(performance.now() - t0);
            const current = await tv.focused();
            if (current !== null) visitedCards.add(current);
            const scrollLeft = await tv.page.locator('.browse[data-view="home"] .browse-row').first().evaluate(node => node.scrollLeft);
            if (scrollLeft > maxScrollLeft) maxScrollLeft = scrollLeft;
        }
        for (let i = 0; i < 6; i++) {
            const t0 = performance.now();
            await tv.remote(37);
            await tv.page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
            frameTimes.push(performance.now() - t0);
        }

        const endMetrics = await readMetrics(cdp);
        const diff = delta(startMetrics, endMetrics);

        await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
        console.log(
            `[perf-budget] home row scroll (16 keys, 6x CPU): layouts=${diff.layouts} recalcs=${diff.styleRecalcs} `
            + `layoutMs=${diff.layoutMs} scriptMs=${diff.scriptMs} `
            + `p50=${percentile(frameTimes, 50)}ms p95=${percentile(frameTimes, 95)}ms `
            + `visitedCards=${visitedCards.size} maxScrollLeft=${Math.round(maxScrollLeft)}`,
        );

        assert.ok(visitedCards.size >= 8, `expected horizontal row scroll to focus >= 8 distinct cards, got ${visitedCards.size}`);
        assert.ok(maxScrollLeft > 0, `expected horizontal row scroll to advance scrollLeft, got ${maxScrollLeft}`);

        assert.ok(diff.layouts <= 70, `expected <= 70 layouts across 16 row moves, got ${diff.layouts}`);
        assert.ok(diff.styleRecalcs <= 95, `expected <= 95 style recalcs across 16 row moves, got ${diff.styleRecalcs}`);
    } finally {
        await tv.page.context().close();
    }
});
