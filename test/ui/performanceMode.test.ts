// Performance Mode (docs/parity-decisions.md): with `html[data-performance-mode]`, Home and the Requests hub draw no
// backdrop, and route changes leave no snapshot to fade. The browse harness never runs initPerformanceMode, so each
// test sets the root attribute itself before mount, as a stored choice would at start.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright";
import { FakeCatalog } from "../native/support/fakeCatalog.ts";
import { FakeHome } from "../native/support/fakeHome.ts";
import { FakeRequests } from "../native/support/fakeRequests.ts";
import { selectLibraryMode } from "./support/library.ts";
import { afterPaint, homeDetailsRead, launchBrowser, openTv, type Tv } from "./support/tv.ts";

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

async function start(tv: Tv, catalog: FakeCatalog, on: boolean): Promise<void> {
    tv.fake.catalog = catalog;
    // Default-off motion would differ from the mode only by the viewer's preference, so leave that off.
    await tv.page.emulateMedia({ reducedMotion: "no-preference" });
    await tv.page.evaluate(() => window.browseHarness.connect());
    await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
    tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
    await tv.jump(5000);
    await tv.eventually(async () => await tv.page.evaluate(() => window.browseHarness.loginPhase) === "signed_in", "sign in");
    await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner"));
    if (on) await tv.page.evaluate(() => document.documentElement.setAttribute("data-performance-mode", ""));
    await tv.page.evaluate(() => window.browseHarness.mount());
    await tv.page.locator('[data-view="home"] [data-section]').first().waitFor();
    await homeDetailsRead(tv);
    await tv.eventually(async () => tv.pendingReplies <= tv.fake.heldReplies, "Home answers delivered");
    await afterPaint(tv);
}

/** Every Home card carries a backdrop of its own, so the marquee always has art to draw. */
function withBackdrops(catalog: FakeHome): FakeHome {
    const route = catalog.route.bind(catalog);
    catalog.route = (method, path, profile, body) => {
        const reply = route(method, path, profile, body);
        if (!path.startsWith("/home/sections") || reply?.status !== 200) return reply;
        const response = reply.body as { sections: { items: Record<string, unknown>[] }[] };
        return { ...reply, body: { ...response, sections: response.sections.map(row => ({ ...row, items: row.items.map(item => ({ ...item, backdrop_url: `/art/bd-${encodeURIComponent(String(item.content_id))}.svg` })) })) } };
    };
    return catalog;
}

const shown = (tv: Tv, selector: string): Promise<number> => tv.page.locator(selector).evaluateAll(nodes => nodes.filter(node => node.getClientRects().length > 0).length);

test("Home draws no wash or marquee art and reads no backdrop in Performance Mode, with the same focus order as default", async () => {
    const orders: (string | null)[][] = [];
    for (const on of [false, true]) {
        const tv = await openTv(browser, { app: "browse" });
        const backdrops: string[] = [];
        tv.page.on("request", request => { if (new URL(request.url()).pathname.startsWith("/art/bd-")) backdrops.push(request.url()); });
        try {
            await start(tv, withBackdrops(new FakeHome()), on);
            if (on) {
                await tv.jump(1000);
                await afterPaint(tv);
                // Thumbnail cards (Continue Watching) show the backdrop as card art; only the marquee read must be gone.
                const cardArt = await tv.page.locator(".browse-art-image").evaluateAll(nodes => nodes.map(node => (node as HTMLImageElement).src));
                assert.deepEqual(backdrops.filter(url => !cardArt.includes(url)), [], "no backdrop image beyond card art is requested after the focus rests");
                assert.equal(await tv.page.locator(".skyline-marquee-art").count(), 0);
                assert.equal(await shown(tv, ".skyline-wash"), 0);
                assert.equal(await shown(tv, ".skyline-hero-scrim"), 0);
            } else {
                await tv.eventually(async () => backdrops.length > 0, "default Home reads its backdrop");
                await tv.eventually(async () => await tv.page.locator(".skyline-marquee-art").count() > 0, "default Home draws marquee art");
                await tv.eventually(async () => await shown(tv, ".skyline-wash") > 0, "default Home shows its wash");
            }
            const order = [await tv.focused()];
            for (const key of [39, 39, 40, 39, 37, 38]) {
                await tv.remote(key);
                await tv.jump(300);
                order.push(await tv.focused());
            }
            orders.push(order);
            const cardArt = await tv.page.locator(".browse-art-image").evaluateAll(nodes => nodes.map(node => (node as HTMLImageElement).src));
            const marqueeReads = backdrops.filter(url => !cardArt.includes(url));
            if (on) assert.deepEqual(marqueeReads, [], "focus moves read no marquee backdrop");
            else assert.ok(marqueeReads.length > 0, "default focus moves read marquee backdrops");
            assert.deepEqual(tv.console, []);
        } finally { await tv.page.context().close(); }
    }
    assert.deepEqual(orders[1], orders[0], "Performance Mode keeps the default focus order");
});

test("the Requests hub drops its backdrop in Performance Mode while the request detail keeps it", async () => {
    for (const on of [false, true]) {
        const tv = await openTv(browser, { app: "browse" });
        try {
            const fake = new FakeRequests();
            const title = fake.title.bind(fake);
            fake.title = () => ({ ...title(), backdrop_path: "/request-backdrop.jpg" });
            await tv.page.route("https://image.tmdb.org/**", route => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><rect width="1280" height="720" fill="blue"/></svg>' }));
            await start(tv, fake, on);
            await tv.page.locator('[data-focus="profiles"]').last().click();
            await tv.page.locator('[data-focus="requests"]').last().click();
            const card = tv.page.locator('[data-focus="movie:949"]').last();
            await card.waitFor();
            await card.focus();
            await tv.page.locator(".requests-preview .requests-hero-title").getByText("Heat", { exact: true }).waitFor();
            assert.equal(await tv.page.locator(".requests-preview .skyline-backdrop").count(), on ? 0 : 1, on ? "hub draws no backdrop" : "default hub draws its backdrop");
            await card.click();
            await tv.page.locator('.browse[data-view="requests:media"]').waitFor();
            await tv.page.locator(".requests-detail-hero .skyline-backdrop").waitFor();
            assert.deepEqual(tv.console, []);
        } finally { await tv.page.context().close(); }
    }
});

test("a deliberate library mode switch leaves no outgoing snapshot in Performance Mode", async () => {
    for (const on of [false, true]) {
        const tv = await openTv(browser, { app: "browse" });
        try {
            await start(tv, new FakeCatalog(), on);
            await tv.page.clock.pauseAt(await tv.page.evaluate(() => Date.now() + 1000));
            await tv.page.locator('[data-focus="movies"]').click();
            await tv.eventually(async () => await tv.page.locator(".browse").getAttribute("data-view") === "library:12", "library:12");
            await tv.jump(200);
            tv.fake.hold("/library/12/collections", true);
            await selectLibraryMode(tv, "Collections");
            assert.equal(await tv.page.locator(".skyline-route-outgoing").count(), on ? 0 : 1);
            assert.equal(await tv.page.locator(".skyline-content-drift").count() > 0, !on);
            assert.deepEqual(tv.console, []);
        } finally { await tv.page.context().close(); }
    }
});
