import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright";
import type { CatalogRoutes, Reply } from "../native/support/fakeSilo.ts";
import { FakeAudiobooks } from "../native/support/fakeAudiobooks.ts";
import { FakeCatalog } from "../native/support/fakeCatalog.ts";
import { FakeSettings } from "../native/support/fakeSettings.ts";
import { fixture } from "../native/support/fakeSilo.ts";
import { PersonalCatalog } from "../native/support/personalCatalog.ts";
import { selectLibraryMode } from "./support/library.ts";
import { launchBrowser, openTv, type Tv } from "./support/tv.ts";

const BACK = 10009;
const IME_DONE = 65376;

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

function wrapCatalog(tv: Tv, override: (method: string, path: string, body: Record<string, unknown> | undefined) => Reply | undefined): void {
    const base = tv.fake.catalog as CatalogRoutes;
    tv.fake.catalog = {
        route(method, path, profile, body, headers) {
            return override(method, path, body) ?? base.route(method, path, profile, body, headers);
        },
    };
}

async function signInAndMount(tv: Tv, seedSavedPreference = false): Promise<void> {
    await tv.page.emulateMedia({ reducedMotion: "reduce" });
    await tv.page.evaluate(() => window.browseHarness.connect());
    await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
    tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
    await tv.jump(5000);
    await tv.eventually(async () => (await tv.page.evaluate(() => window.browseHarness.loginPhase)) === "signed_in", "sign in");
    assert.equal(await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner")), "selected");
    if (seedSavedPreference) {
        await tv.page.evaluate(() => window.browseHarness.seedShowAudiobooks(true));
    }
    await tv.page.evaluate(() => window.browseHarness.mount(true));
    await tv.page.locator('[data-view="home"]').waitFor();
}

test("Settings hides Show Audiobooks, audiobook Customize Rows libraries, Add Row collection requests, and Audiobook skip intervals by default", async () => {
    const tv = await openTv(browser, { app: "browse" });
    tv.fake.catalog = new FakeAudiobooks();
    new FakeSettings(tv.fake);
    tv.fake.extraRoutes.push((method, path) => {
        const [route, query = ""] = path.split(/(?=\?)/);
        if (method === "GET" && path === "/sections/recipes") return { status: 200, body: fixture("list_section_recipes_ok") };
        if (method === "GET" && path === "/collections") return { status: 200, body: fixture("list_collections_ok") };
        if (route === "/profile/sections/settings" && query === "?scope=home") {
            return {
                status: 200,
                body: {
                    items: [
                        { id: "continue_watching", section_type: "continue_watching", title: "Continue Watching", default_title: "Continue Watching", featured: false, item_limit: 20, hidden: false, is_custom: false, customized: false, position: 0 },
                        { id: "recently_added", section_type: "recently_added", title: "Recently Added", default_title: "Recently Added", featured: false, item_limit: 20, hidden: false, is_custom: false, customized: false, position: 1 },
                    ],
                },
            };
        }
        if (route === "/profile/sections" && query === "?scope=home") return { status: 200, body: { items: [] } };
        return undefined;
    });
    try {
        await signInAndMount(tv, true);
        await tv.page.locator('[data-focus="profiles"]').click();
        await tv.page.locator('[data-focus="settings"]').click();
        await tv.page.getByRole("switch", { name: "Show Title Art", exact: true }).waitFor();

        assert.equal(await tv.page.locator('[data-focus="show-audiobooks"]').count(), 0);
        const generalHeaders = await tv.page.locator(".settings-section-header").allTextContents();
        assert.equal(generalHeaders.includes("TOP MENU"), false);

        const customizeKeys = await tv.page.locator('[data-focus^="customize-rows:"]').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-focus")));
        assert.deepEqual(customizeKeys, ["customize-rows:home", "customize-rows:12", "customize-rows:13", "customize-rows:15"]);
        assert.equal(customizeKeys.includes("customize-rows:14"), false);

        await tv.page.locator('[data-focus="customize-rows:home"]').click();
        await tv.page.locator(".rows-editor-row").first().waitFor();
        await tv.page.locator('[data-focus="add-row"]').click();
        await tv.page.locator('.rows-editor-add [data-focus="server"]').click();
        await tv.eventually(async () => tv.fake.requests.some(request => request.path === "/library/12/collections"), "video server collections read");
        assert.equal(tv.fake.requests.some(request => /^\/librar(?:y|ies)\/14\/collections/.test(request.path)), false);

        await tv.remote(BACK);
        await tv.page.locator(".rows-editor-add").waitFor({ state: "detached" });
        await tv.remote(BACK);
        await tv.page.locator(".rows-editor").waitFor({ state: "detached" });
        await tv.page.locator('[data-focus="playback"]').click();
        await tv.page.locator('[data-focus="seek-back"]').waitFor();

        assert.equal(await tv.page.locator('[data-focus="seek-back"], [data-focus="seek-forward"]').count(), 2);
        assert.equal(await tv.page.locator('[data-focus="audiobook-seek-back"], [data-focus="audiobook-seek-forward"]').count(), 0);
        const playbackHeaders = await tv.page.locator(".settings-section-header").allTextContents();
        assert.equal(playbackHeaders.includes("AUDIOBOOKS"), false);
        assert.equal(await tv.page.locator(".settings-value", { hasText: "Used by the audiobook player's skip buttons." }).count(), 0);
        assert.deepEqual(tv.console, []);
    } finally {
        await tv.page.context().close();
    }
});

test("Pre-seeded showAudiobooks localStorage is ignored across Top Bar, Search, and Favorites", async () => {
    const tv = await openTv(browser, { app: "browse" });
    const catalog = new PersonalCatalog();
    catalog.add({ id: "audiobook:ab1", type: "audiobook", title: "Northern Drift", libraryId: "14", year: 2024 });
    tv.fake.catalog = catalog;
    wrapCatalog(tv, (method, path) => {
        const url = new URL(path, "https://fake.invalid");
        if (method === "GET" && url.pathname === "/catalog" && url.searchParams.has("q")) {
            return {
                status: 200,
                body: {
                    items: [
                        { content_id: "movie:m0001", type: "movie", title: "Movie 0001", year: 1991 },
                        { content_id: "audiobook:ab1", type: "audiobook", title: "Northern Drift", year: 2024 },
                    ],
                    total: 2,
                    total_exact: true,
                    page: { has_more: false },
                },
            };
        }
        return undefined;
    });
    try {
        await signInAndMount(tv, true);

        const rootKeys = await tv.page.locator(".skyline-roots [data-focus]").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-focus")));
        assert.deepEqual(rootKeys, ["home", "movies", "series", "for_you", "calendar"]);

        await tv.page.locator('[data-focus="search"]').click();
        assert.equal(await tv.page.locator("#browse-search").getAttribute("placeholder"), "Search movies and series...");
        await tv.page.fill("#browse-search", "Dune");
        await tv.remote(IME_DONE);
        await tv.page.locator('[data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('[data-focus="search-filter:audiobook"]').count(), 0);
        assert.equal(await tv.page.locator('[data-focus="audiobook:ab1"]').count(), 0);
        const searchTypes = tv.fake.requests
            .filter(request => request.path.startsWith("/catalog?q="))
            .map(request => new URL(request.path, "https://fake.invalid").searchParams.get("type"));
        assert.ok(searchTypes.length > 0 && searchTypes.every(type => type === "video" || type === "video_with_episodes"));

        await tv.remote(BACK);
        await tv.page.locator('[data-view="home"]').waitFor();

        await tv.page.locator('[data-focus="for_you"]').focus();
        await tv.remote(40);
        await tv.page.locator('[data-focus="favorites"]').click();
        await tv.page.locator('[data-focus="filter:movie"]').waitFor();
        const filterKeys = await tv.page.locator(".personal-filters .browse-button").evaluateAll(nodes => nodes.map(node => node.getAttribute("data-focus")));
        assert.deepEqual(filterKeys, ["filter:movie", "filter:series"]);

        for (const id of catalog.titles.keys()) catalog.excluded.add(id);
        catalog.excluded.delete("audiobook:ab1");
        await tv.page.evaluate(() => {
            window.browseHarness.destroy();
            window.browseHarness.mount(true);
        });
        await tv.page.locator('[data-view="home"]').waitFor();
        await tv.page.locator('[data-focus="for_you"]').focus();
        await tv.remote(40);
        await tv.page.locator('[data-focus="favorites"]').click();
        await tv.page.locator(".personal-empty").waitFor();
        assert.equal(await tv.page.locator(".personal-filters").count(), 0);
        assert.deepEqual(tv.console, []);
    } finally {
        await tv.page.context().close();
    }
});

test("Home, For You, History, Watchlist, expanded Home section, and Collections exclude audiobooks and keep counts and empty rows clean", async () => {
    const tv = await openTv(browser, { app: "browse" });
    tv.fake.catalog = new FakeCatalog();
    const movieCard = { content_id: "movie:m0001", type: "movie", title: "Movie 0001", year: 1991 };
    const bookCard = { content_id: "audiobook:ab1", type: "audiobook", title: "Northern Drift", year: 2024 };
    wrapCatalog(tv, (method, path, body) => {
        const url = new URL(path, "https://fake.invalid");
        if (method === "GET" && url.pathname === "/home/sections") {
            return {
                status: 200,
                body: {
                    sections: [
                        { id: "listen", section_type: "continue_watching", title: "Continue Listening", total_count: 1, items: [bookCard] },
                        { id: "books-only", section_type: "recently_added", title: "Audiobooks Only", total_count: 1, items: [bookCard] },
                        { id: "mixed-home", section_type: "recently_added", title: "Recently Added Mix", total_count: 2, items: [movieCard, bookCard] },
                    ],
                },
            };
        }
        if (method === "GET" && url.pathname === "/recommendations/discover") {
            return {
                status: 200,
                body: {
                    items: [
                        { type: "recently_added", title: "Audiobook Picks", kind: "recently-added", items: [bookCard] },
                        { type: "popular", title: "For You Mixed", kind: "popular", items: [movieCard, bookCard] },
                    ],
                },
            };
        }
        if (method === "GET" && url.pathname === "/watchlist") {
            return { status: 200, body: { items: [movieCard, bookCard], page: { has_more: false } } };
        }
        if (method === "POST" && url.pathname === "/catalog/query") {
            if (body?.source === "history" || body?.source === "library_collection" || (body?.source === "section" && body?.section_id === "mixed-home")) {
                return {
                    status: 200,
                    body: {
                        window_cursor: "w",
                        effective_sort: { field: "title", order: "asc" },
                        items: [movieCard, bookCard],
                        total: 2,
                        total_exact: true,
                        page: { has_more: false },
                    },
                };
            }
        }
        return undefined;
    });
    try {
        await signInAndMount(tv, true);

        assert.equal(await tv.page.locator('[data-section="listen"]').count(), 0);
        assert.equal(await tv.page.locator('[data-section="books-only"]').count(), 0);
        assert.deepEqual(
            await tv.page.locator('[data-section="mixed-home"] .browse-card:not(.skyline-explore)').evaluateAll(nodes => nodes.map(node => node.getAttribute("data-focus"))),
            ["movie:m0001"],
        );

        await tv.page.locator('[data-focus="expand:mixed-home"]').click();
        await tv.page.locator('.section-catalog-grid [data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('.section-catalog-grid [data-focus="audiobook:ab1"]').count(), 0);
        assert.equal(await tv.page.locator(".section-catalog-count").textContent(), "1 item");
        await tv.remote(BACK);
        await tv.page.locator('[data-view="home"]').waitFor();

        await tv.page.locator('[data-focus="for_you"]').click();
        await tv.page.locator('[data-view="for_you"] [data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('[data-view="for_you"] .home-section').count(), 1);
        assert.equal(await tv.page.locator('[data-view="for_you"] [data-focus="audiobook:ab1"]').count(), 0);

        await tv.page.locator('[data-focus="for_you"]').focus();
        await tv.remote(40);
        await tv.page.locator('[data-focus="watchlist"]').click();
        await tv.page.locator('[data-view="personal:watchlist"] [data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('[data-view="personal:watchlist"] [data-focus="audiobook:ab1"]').count(), 0);
        await tv.remote(BACK);
        await tv.remote(BACK);
        await tv.page.locator('[data-view="for_you"]').waitFor();

        await tv.page.locator('[data-focus="profiles"]').click();
        await tv.page.locator('[data-focus="history"]').click();
        await tv.page.locator('[data-view="personal:history"] [data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('[data-view="personal:history"] [data-focus="audiobook:ab1"]').count(), 0);
        assert.equal(await tv.page.locator(".personal-count").textContent(), "1 item");
        await tv.remote(BACK);
        await tv.page.locator('[data-view="for_you"]').waitFor();

        await tv.page.locator('[data-focus="movies"]').click();
        await tv.page.locator('[data-view^="library:"]').waitFor();
        await selectLibraryMode(tv, "Collections");
        await tv.page.locator('[data-focus="collection:highlights"]').click();
        await tv.page.locator('.collection-detail-grid [data-focus="movie:m0001"]').waitFor();
        assert.equal(await tv.page.locator('.collection-detail-grid [data-focus="audiobook:ab1"]').count(), 0);
        assert.equal(await tv.page.locator(".collection-detail-actions .browse-text").textContent(), "1 item");
        assert.deepEqual(tv.console, []);
    } finally {
        await tv.page.context().close();
    }
});
