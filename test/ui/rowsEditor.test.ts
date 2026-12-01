import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Browser } from "playwright";
import { FakeCatalog } from "../native/support/fakeCatalog.ts";
import { problem, type Reply } from "../native/support/fakeSilo.ts";
import { launchBrowser, openTv, type Tv } from "./support/tv.ts";

let browser: Browser;
before(async () => { browser = await launchBrowser(); });
after(async () => { await browser.close(); });

function settingsBody(): unknown {
    const row = (id: string, title: string, position: number, extra: Record<string, unknown> = {}) => ({
        id, section_type: id, title, default_title: title, featured: false, item_limit: 20, hidden: false, is_custom: false, customized: false, position, ...extra,
    });
    return { items: [
        row("continue_watching", "Continue Watching", 0),
        row("books", "Books for you", 1),
        row("recently_added", "Recently Added", 2),
        row("trending", "Trending", 3, { hidden: true, customized: true }),
        row("mine", "My Picks", 4, { section_type: "collection", is_custom: true, customized: true, config: { user_collection_id: "col-1" } }),
    ] };
}

const SAVED = { items: [
    { id: "ovr-trending", section_id: "trending", position: null, hidden: true, removed: false, section_type: "", title: "", featured: null, item_limit: null, is_user_added: false, user_section_type: "", user_title: "" },
    { id: "mine", section_id: "", position: 4, hidden: false, removed: false, section_type: "", title: "", featured: null, item_limit: 20, is_user_added: true, user_section_type: "collection", user_title: "My Picks", user_config: { user_collection_id: "col-1" } },
] };

interface Sections { settingsReply: () => Reply; putReply: () => Reply; readonly puts: { readonly path: string; readonly body: unknown }[] }

const SCOPE = /^\?scope=(home|library&library_id=\d+)$/;

async function setup(): Promise<{ tv: Tv; sections: Sections }> {
    const tv = await openTv(browser, { app: "browse" });
    tv.fake.catalog = new FakeCatalog();
    const sections: Sections = { settingsReply: () => ({ status: 200, body: settingsBody() }), putReply: () => ({ status: 204 }), puts: [] };
    tv.fake.extraRoutes.push((method, path, _headers, body) => {
        const [route, query = ""] = path.split(/(?=\?)/);
        if (!SCOPE.test(query)) return undefined;
        if (method === "GET" && route === "/profile/sections/settings") return sections.settingsReply();
        if (method === "GET" && route === "/profile/sections") return { status: 200, body: SAVED };
        if (method === "PUT" && route === "/profile/sections") { sections.puts.push({ path, body }); return sections.putReply(); }
        return undefined;
    });
    await tv.page.evaluate(() => window.browseHarness.connect());
    await tv.eventually(async () => tv.fake.devices.size > 0, "device code");
    tv.fake.approve([...tv.fake.devices.keys()][0] ?? "");
    await tv.jump(5000);
    await tv.eventually(async () => await tv.page.evaluate(() => window.browseHarness.loginPhase) === "signed_in", "sign in");
    await tv.page.evaluate(() => window.browseHarness.selectProfile("p-owner"));
    await tv.page.evaluate(() => window.browseHarness.mount(true));
    await tv.page.locator('[data-view="home"] [data-focus]').first().waitFor();
    await tv.eventually(async () => tv.pendingReplies === 0, "Home settled");
    return { tv, sections };
}

async function openEditor(tv: Tv, page = "home"): Promise<void> {
    await tv.page.locator('[data-focus="profiles"]').focus();
    await tv.page.keyboard.press("Enter");
    await tv.page.getByRole("menuitem", { name: "Settings", exact: true }).click();
    const entry = tv.page.locator(`[data-focus="customize-rows:${page}"]`);
    await entry.waitFor();
    await entry.focus();
    await tv.page.keyboard.press("Enter");
    await tv.page.locator(".rows-editor").waitFor();
}

const focusedKey = (tv: Tv): Promise<string | null> => tv.page.evaluate(() => document.activeElement?.getAttribute("data-focus") ?? null);
const rowTitles = (tv: Tv): Promise<string[]> => tv.page.locator(".rows-editor-row .rows-editor-row-title").allTextContents();
const positions = (body: unknown): [string, unknown, unknown][] =>
    (body as { overrides: { id: string; section_id?: string; position: unknown; hidden: unknown }[] }).overrides.map(entry => [entry.section_id ?? entry.id, entry.position, entry.hidden]);

test("General offers Customize Rows for Home and each visible library, and the editor lists Home's rows with artwork", async () => {
    const { tv } = await setup();
    try {
        await tv.page.locator('[data-focus="profiles"]').focus();
        await tv.page.keyboard.press("Enter");
        await tv.page.getByRole("menuitem", { name: "Settings", exact: true }).click();
        await tv.page.locator('[data-focus="customize-rows:home"]').waitFor();
        const group = await tv.page.locator('[data-focus^="customize-rows:"]').evaluateAll(nodes => nodes.map(node => [node.getAttribute("data-focus"), node.querySelector(".settings-row-title")?.textContent, node.querySelector(".settings-row-value")?.textContent]));
        assert.deepEqual(group, [
            ["customize-rows:home", "Home", "Customize Rows"],
            ["customize-rows:12", "Movies", "Customize Rows"],
            ["customize-rows:13", "Shows", "Customize Rows"],
            ["customize-rows:14", "Audiobooks", "Customize Rows"],
        ], "the hidden Archive library is not offered");
        assert.equal(await tv.page.locator(".settings-section-header", { hasText: "HOME AND LIBRARY ROWS" }).count(), 1);
        assert.equal(await tv.page.getByText("Reorder, hide, and add rows", { exact: false }).count(), 0, "no footer promising Add Row before it ships");
        const before = tv.fake.requests.length;
        await tv.page.locator('[data-focus="customize-rows:home"]').focus();
        assert.equal(tv.fake.requests.length, before, "focus reads nothing");
        await tv.page.keyboard.press("Enter");
        await tv.page.locator(".rows-editor-row").first().waitFor();
        assert.equal(await tv.page.locator(".rows-editor-title").textContent(), "Customize Home");
        assert.deepEqual(await rowTitles(tv), ["Continue Watching", "Books for you", "Recently Added", "My Picks"]);
        assert.equal(await focusedKey(tv), "continue_watching");
        assert.ok(await tv.page.locator('.rows-editor-row[data-focus="recently_added"] .rows-editor-poster').count() > 0, "a row with cached cards shows posters");
        assert.equal(await tv.page.locator('.rows-editor-row[data-focus="mine"] .rows-editor-filmstrip.is-empty').count(), 1, "a row with nothing cached shows its symbol");
        assert.deepEqual(await tv.page.locator(".rows-editor-row .rows-editor-badge").allTextContents(), ["Server", "Server", "Server", "Yours"]);
        assert.deepEqual(await tv.page.locator(".rows-editor-pill").allTextContents(), ["Hidden Rows (1)", "Done"]);
        assert.equal(await tv.page.locator(".browse.settings").isHidden(), true, "the editor is an opaque page over Settings");
        assert.equal(await tv.page.locator(".rows-editor-page").getAttribute("dir"), null, "the editor follows the page direction, so Arabic mirrors it");
        for (let step = 0; step < 4; step++) await tv.page.keyboard.press("ArrowDown");
        assert.equal(await focusedKey(tv), "hidden-rows");
        await tv.page.keyboard.press("Enter");
        assert.equal(await focusedKey(tv), "trending");
        assert.equal(await tv.page.locator(".rows-editor-hidden-header").textContent(), "Hidden Rows (1)");
        await tv.remote(10009);
        await tv.page.locator('[data-focus="customize-rows:home"]').waitFor();
        assert.equal(await focusedKey(tv), "customize-rows:home");
        assert.equal(await tv.page.locator(".rows-editor").count(), 0);
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("a grabbed row moves with Up and Down and saves on drop; Done waits for the save, then Home reads its rows again", async () => {
    const { tv, sections } = await setup();
    try {
        await openEditor(tv);
        await tv.page.locator(".rows-editor-row").first().waitFor();
        await tv.page.keyboard.press("Enter");
        assert.equal(await tv.page.locator(".rows-editor-row.is-grabbed").getAttribute("data-focus"), "continue_watching");
        assert.equal(await tv.page.locator(".rows-editor-title").textContent(), "Reorder Continue Watching");
        await tv.page.keyboard.press("ArrowDown");
        await tv.page.keyboard.press("ArrowDown");
        assert.deepEqual(await rowTitles(tv), ["Books for you", "Recently Added", "Continue Watching", "My Picks"]);
        assert.equal(sections.puts.length, 0, "nothing saves while the row moves");
        await tv.page.keyboard.press("ArrowUp");
        const hold = tv.fake.hold("/profile/sections");
        await tv.page.keyboard.press("Enter");
        await tv.eventually(async () => sections.puts.length === 1, "drop saves");
        assert.deepEqual(positions(sections.puts[0]?.body), [["books", 0, false], ["continue_watching", 1, false], ["recently_added", 2, false], ["trending", 3, true], ["mine", 4, false]]);
        assert.equal(await focusedKey(tv), "continue_watching");
        await tv.page.locator(".rows-editor-saving").waitFor();
        for (let step = 0; step < 4; step++) await tv.page.keyboard.press("ArrowDown");
        await tv.page.keyboard.press("ArrowRight");
        assert.equal(await focusedKey(tv), "done");
        await tv.page.keyboard.press("Enter");
        await tv.jump(500);
        assert.equal(await tv.page.locator(".rows-editor").count(), 1, "still open while the save is out");
        hold.release();
        await tv.page.locator('[data-focus="customize-rows:home"]').waitFor();
        assert.equal(await focusedKey(tv), "customize-rows:home");
        const reads = () => tv.fake.requests.filter(request => request.path.startsWith("/home/sections")).length;
        const before = reads();
        await tv.remote(10009);
        await tv.remote(10009);
        await tv.page.locator('[data-view="home"]').waitFor();
        await tv.eventually(async () => reads() > before, "Home rereads its rows");
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("Play/Pause opens Row Options with focus; a refused hide restores the rows and shows the error", async () => {
    const { tv, sections } = await setup();
    try {
        sections.putReply = () => problem(403, "permission_denied", "This profile cannot change its rows");
        await openEditor(tv);
        await tv.page.locator(".rows-editor-row").first().waitFor();
        await tv.page.keyboard.press("ArrowDown");
        await tv.page.keyboard.press("MediaPlayPause");
        const panel = tv.page.locator(".rows-editor-options-panel");
        await panel.waitFor();
        assert.deepEqual(await panel.locator(".browse-button").allTextContents(), ["Hide Row", "Move to Top", "Move to Bottom"]);
        assert.equal(await focusedKey(tv), "toggle-visibility");
        assert.equal(await tv.page.locator(".rows-editor-page").getAttribute("aria-hidden"), "true");
        await tv.page.keyboard.press("ArrowDown");
        assert.equal(await focusedKey(tv), "move-top");
        await tv.remote(10009);
        await panel.waitFor({ state: "detached" });
        assert.equal(await focusedKey(tv), "books", "closing returns focus to the row");
        await tv.page.keyboard.press("MediaPlayPause");
        await panel.waitFor();
        await tv.page.keyboard.press("Enter");
        await panel.waitFor({ state: "detached" });
        await tv.eventually(async () => sections.puts.length === 1, "hide saves");
        await tv.page.locator(".rows-editor-error").waitFor();
        assert.equal(await tv.page.locator(".rows-editor-error").textContent(), "This profile cannot change its rows");
        assert.deepEqual(await rowTitles(tv), ["Continue Watching", "Books for you", "Recently Added", "My Picks"], "the refused hide is undone");
        for (let step = 0; step < 4; step++) await tv.page.keyboard.press("ArrowDown");
        await tv.page.keyboard.press("ArrowRight");
        await tv.page.keyboard.press("Enter");
        await tv.eventually(async () => tv.pendingReplies === 0, "settled");
        assert.equal(await tv.page.locator(".rows-editor").count(), 1);
        await tv.page.keyboard.press("Enter");
        await tv.page.locator('[data-focus="customize-rows:home"]').waitFor();
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("a failed load shows the error with Retry and Done, and Retry loads the rows", async () => {
    const { tv, sections } = await setup();
    try {
        sections.settingsReply = () => problem(500, "internal", "Rows are unavailable");
        await openEditor(tv);
        await tv.page.locator(".rows-editor-failed").waitFor();
        assert.equal(await tv.page.locator(".rows-editor-failed p").textContent(), "Rows are unavailable");
        assert.deepEqual(await tv.page.locator(".rows-editor-pill").allTextContents(), ["Retry", "Done"]);
        assert.equal(await focusedKey(tv), "retry");
        sections.settingsReply = () => ({ status: 200, body: settingsBody() });
        await tv.page.keyboard.press("Enter");
        await tv.page.locator(".rows-editor-row").first().waitFor();
        assert.equal(await focusedKey(tv), "continue_watching");
        assert.equal(await tv.page.locator(".rows-editor-error").count(), 0);
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});

test("a library's editor reads and saves that library's rows only, and returns to its Settings row", async () => {
    const { tv, sections } = await setup();
    try {
        const before = tv.fake.requests.length;
        await openEditor(tv, "12");
        await tv.page.locator(".rows-editor-row").first().waitFor();
        assert.equal(await tv.page.locator(".rows-editor-title").textContent(), "Customize Movies");
        const reads = tv.fake.requests.slice(before).map(request => request.path).filter(path => path.startsWith("/profile/sections"));
        assert.deepEqual(reads.sort(), ["/profile/sections/settings?scope=library&library_id=12", "/profile/sections?scope=library&library_id=12"]);
        await tv.page.keyboard.press("MediaPlayPause");
        await tv.page.locator(".rows-editor-options-panel").waitFor();
        await tv.page.keyboard.press("Enter");
        await tv.eventually(async () => sections.puts.length === 1, "hide saves");
        assert.equal(sections.puts[0]?.path, "/profile/sections?scope=library&library_id=12");
        assert.deepEqual(positions(sections.puts[0]?.body).find(([id]) => id === "continue_watching"), ["continue_watching", null, true]);
        await tv.eventually(async () => tv.pendingReplies === 0, "settled");
        await tv.remote(10009);
        await tv.page.locator('[data-focus="customize-rows:12"]').waitFor();
        assert.equal(await focusedKey(tv), "customize-rows:12");
        assert.deepEqual(tv.console, []);
    } finally { await tv.page.context().close(); }
});
