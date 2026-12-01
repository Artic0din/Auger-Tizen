// The collections row on movie and series Details (silo-apple b4da090b TVItemCollectionsRow.swift).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import type { Browser } from "playwright";
import { FakeDetails } from "../native/support/fakeDetails.ts";
import { launchBrowser, openTv, type Tv } from "./support/tv.ts";

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

const fixture = (name: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../src/contracts/v2/fixtures/${name}.json`, import.meta.url), "utf8")) as Record<string, unknown>;
const SERIES = '[data-section="recently_added"] [data-focus="series:s1"]';
const MOVIE = '[data-section="recently_added"] [data-focus="movie:m0001"]';
const ROW = '[data-detail-section="collections"]';
const BACK = 10009;
const BOX_SET = {
    id: "1241", library_id: "12", title: "Harry Potter Collection", poster_url: "/art/potter.svg", movie_count: 1, played_count: 0, first_year: 2001, last_year: 2001,
    items: [{ content_id: "movie:m0001", type: "movie", title: "Philosopher's Stone", year: 2001, poster_url: "/art/hp1.svg" }],
};
const [UP, RIGHT, DOWN] = [38, 39, 40];

function collectionsTest(name: string, answer: (id: string) => { status: number; json: unknown }, body: (tv: Tv, reads: () => number) => Promise<void>): void {
    test(name, async () => {
        const tv = await openTv(browser, { app: "browse", locale: "en-AU" });
        const details = new FakeDetails();
        details.searchCapabilities = { ...details.searchCapabilities, box_sets: true, item_collections: true };
        tv.fake.catalog = details;
        let reads = 0;
        try {
            await tv.page.route("**/api/v2/catalog/items/*/collections?**", route => {
                reads += 1;
                const id = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-2) ?? "");
                const { status, json } = answer(id);
                return route.fulfill({ status, json });
            });
            await tv.page.route("**/api/v2/catalog/items/*/box-set?**", route => route.fulfill({ json: {} }));
            await tv.page.evaluate(() => window.browseHarness.connect());
            await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
            tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
            await tv.jump(5000);
            await tv.eventually(() => tv.page.evaluate(() => window.browseHarness.loginPhase === "signed_in"), "login");
            await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner"));
            await tv.page.evaluate(() => window.browseHarness.mount());
            await body(tv, () => reads);
            assert.deepEqual(tv.console, []);
        } finally { await tv.page.context().close(); }
    });
}

const headings = (tv: Tv): Promise<string[]> => tv.page.locator(".browse > .browse-section-title").allInnerTexts();
const keys = (tv: Tv): Promise<(string | null)[]> => tv.page.locator(`${ROW} .browse-card`).evaluateAll(nodes => nodes.map(node => node.getAttribute("data-focus")));

collectionsTest("several collections show an Also in row after the box set, each card opening its collection", () => ({ status: 200, json: fixture("list_catalog_item_collections_ok") }), async tv => {
    await tv.page.route("**/api/v2/catalog/items/movie%3Am0001/box-set?**", route => route.fulfill({ json: { box_set: BOX_SET } }));
    await tv.page.locator(MOVIE).first().click();
    await tv.page.locator(`${ROW} .browse-card`).first().waitFor();
    await tv.page.locator('.box-set-row [data-focus="box-set-explore"]').waitFor();
    assert.deepEqual(await keys(tv), ["collection:library:01J9Z8C3W4R5T6Y7U8I9O0P1Q2", "collection:user:c1"]);
    const titles = await headings(tv);
    assert.equal(titles[titles.indexOf("Also in") - 1], "Harry Potter Collection", titles.join(", "));
    const related = titles.indexOf("Related Movies");
    assert.ok(related === -1 || titles.indexOf("Also in") < related, `Also in comes before Related Movies: ${titles.join(", ")}`);
    const card = await tv.page.locator(`${ROW} .browse-art`).first().boundingBox();
    assert.equal(Math.round(card?.width ?? 0), 220);
    assert.equal(Math.round(card?.height ?? 0), 330);
    await tv.page.locator(`${ROW} [data-focus="collection:library:01J9Z8C3W4R5T6Y7U8I9O0P1Q2"]`).click();
    await tv.page.locator(".browse-title", { hasText: "Crime classics" }).waitFor();
    const read = tv.fake.requests.filter(request => request.path.startsWith("/catalog/query")).at(-1)?.body as Record<string, unknown>;
    assert.equal(read.collection_id, "01J9Z8C3W4R5T6Y7U8I9O0P1Q2");
});

collectionsTest("one collection shows its other titles under its name after Cast, ending with Explore all", () => ({ status: 200, json: fixture("list_catalog_item_collections_single_preview") }), async tv => {
    await tv.page.locator(SERIES).first().click();
    await tv.page.locator(`${ROW} [data-focus="item-collections-explore"]`).waitFor();
    assert.deepEqual(await keys(tv), ["movie:harbor-lights-2019", "item-collections-explore"]);
    const titles = await headings(tv);
    assert.equal(titles[titles.indexOf("Crime classics") - 1], "Cast & Crew", titles.join(", "));
    await tv.page.locator(`${ROW} [data-focus="item-collections-explore"]`).click();
    await tv.page.locator(".browse-title", { hasText: "Crime classics" }).waitFor();
    await tv.remote(BACK);
    await tv.page.locator(`${ROW} [data-focus="movie:harbor-lights-2019"]`).click();
    await tv.eventually(async () => tv.fake.requests.some(request => request.path.startsWith("/catalog/items/movie%3Aharbor-lights-2019")), "the title's Details read");
});

collectionsTest("a 404 or an empty answer leaves no row and no error", id => id === "movie:m0001" ? { status: 404, json: fixture("list_catalog_item_collections_ok") } : { status: 200, json: { items: [], preview_items: [] } }, async (tv, reads) => {
    await tv.page.locator(MOVIE).first().click();
    await tv.eventually(async () => reads() === 1, "the movie's read");
    await tv.page.locator('[data-detail-section="related"] .browse-card').first().waitFor();
    assert.equal(await tv.page.locator(ROW).count(), 0);
    await tv.remote(BACK);
    await tv.page.locator(SERIES).first().click();
    await tv.eventually(async () => reads() === 2, "the series' read");
    await tv.page.locator('[data-detail-section="related"] .browse-card').first().waitFor();
    assert.equal(await tv.page.locator(ROW).count(), 0);
});

collectionsTest("coming back to the row lands on the card last left, and moving through it reads nothing", () => ({ status: 200, json: fixture("list_catalog_item_collections_ok") }), async (tv, reads) => {
    await tv.page.locator(MOVIE).first().click();
    await tv.page.locator(`${ROW} .browse-card`).first().waitFor();
    await tv.page.locator(`${ROW} .browse-card`).first().focus();
    await tv.jump(500);
    const before = tv.fake.requests.length;
    await tv.remote(RIGHT); await tv.jump(500);
    assert.equal(await tv.focused(), "collection:user:c1");
    await tv.remote(UP); await tv.jump(500);
    assert.notEqual(await tv.focused(), "collection:user:c1");
    await tv.remote(DOWN); await tv.jump(500);
    assert.equal(await tv.focused(), "collection:user:c1", "the card last left");
    assert.equal(tv.fake.requests.length, before, "focus moves fetch nothing");
    assert.equal(reads(), 1);
});
