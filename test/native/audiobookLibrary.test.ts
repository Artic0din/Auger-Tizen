import assert from "node:assert/strict";
import { test } from "node:test";
import { operations } from "../../src/api/operations.ts";
import { decodeCard, type Card, type UserLibrary } from "../../src/contracts/v2/catalog.ts";
import { decodeCatalogQueryPage } from "../../src/contracts/v2/discovery.ts";
import { translate } from "../../src/i18n/translate.ts";
import { AUDIOBOOKS_ENABLED, ShowAudiobooks } from "../../src/ui/audiobookPreference.ts";
import { browseCardDestination, destinationOf, filterCatalogPage, filterSectionCards, searchScope, visibleLibraries } from "../../src/ui/browseModel.ts";
import { homeRowLayout, homeRows } from "../../src/ui/browseViews.ts";
import { libraryScope } from "../../src/ui/libraryDiscovery.ts";
import { sortKeysFor } from "../../src/ui/libraryBrowse.ts";
import { navigationRoots } from "../../src/ui/navigation.ts";
import { readPersonalPage } from "../../src/ui/personalLists.ts";
import { browsableRows, shownRows } from "../../src/ui/recommendationsView.ts";

const wire = (type: string): Record<string, unknown> => ({ content_id: "audiobook:dune", type, title: "Dune", poster_url: "/art/dune" });
const card = (type: Card["type"]): Card => ({ id: "audiobook:dune", type, title: "Dune", year: undefined, posterUrl: undefined, seriesId: undefined, seriesTitle: undefined, seasonNumber: undefined, episodeNumber: undefined });
const withoutSeed = (destination: ReturnType<typeof destinationOf>): unknown => {
    assert.equal(destination?.kind, "audiobook");
    const { seed: _seed, ...rest } = destination as Extract<NonNullable<typeof destination>, { kind: "audiobook" }>;
    return rest;
};
const library = (id: string, type: UserLibrary["type"]): UserLibrary => ({ id, name: type, type, sortOrder: Number(id) });

test("a card keeps its audiobook media type, under every spelling Apple accepts", () => {
    for (const spelling of ["audiobook", "audiobooks", "book", "books"]) assert.equal(decodeCard(wire(spelling), "card").type, "audiobook", spelling);
    assert.equal(decodeCard(wire("podcast"), "card").type, "unknown");
});

test("audiobook query cards keep their type and route only when audiobooks are enabled", () => {
    const page = decodeCatalogQueryPage({ items: [wire("audiobook")], page: { has_more: false }, total: 1, total_exact: true, window_cursor: "w" });
    assert.equal(page.items[0]?.type, "audiobook");
    assert.equal(destinationOf(page.items[0] as Card), undefined);
    assert.deepEqual(withoutSeed(destinationOf(page.items[0] as Card, true)), { kind: "audiobook", id: "audiobook:dune", title: "Dune" });
});

test("Home, For You and Search hide audiobook destinations by default and open them when opted in", () => {
    assert.equal(destinationOf(card("audiobook")), undefined);
    assert.equal(browseCardDestination(card("audiobook")), undefined);
    assert.deepEqual(withoutSeed(destinationOf(card("audiobook"), true)), { kind: "audiobook", id: "audiobook:dune", title: "Dune" });
    assert.deepEqual(withoutSeed(browseCardDestination(card("audiobook"), true)), { kind: "audiobook", id: "audiobook:dune", title: "Dune" });
    // A series id on an audiobook never reroutes it to a series page.
    assert.deepEqual(withoutSeed(browseCardDestination({ ...card("audiobook"), seriesId: "series:s", episodeNumber: 2 }, true)), { kind: "audiobook", id: "audiobook:dune", title: "Dune" });
});

// silo-apple TVItemDetailRouteSeed(SectionItem): the card's title, year, poster and thumbhash paint the loading frame.
test("an audiobook card opens its detail with the seed Apple's loading frame paints when opted in", () => {
    const destination = destinationOf({ ...card("audiobook"), year: 1965, posterUrl: "/art/dune", posterThumbhash: "hash" }, true);
    assert.equal(destination?.kind, "audiobook");
    const seed = (destination as Extract<NonNullable<typeof destination>, { kind: "audiobook" }>).seed;
    assert.deepEqual([seed?.type, seed?.title, seed?.year, seed?.posterUrl, seed?.posterThumbhash], ["audiobook", "Dune", 1965, "/art/dune", "hash"]);
});

test("a row of only audiobooks is square; any other mix keeps Apple's layout", () => {
    const book = { type: "audiobook" } as const;
    assert.equal(homeRowLayout("recently_added", [book, book]), "square");
    assert.equal(homeRowLayout("recently_added", [book, { type: "movie" }]), "poster");
    assert.equal(homeRowLayout("recently_added", []), "poster");
    // Apple checks the still rows first: Continue Watching stays a resume row of stills.
    assert.equal(homeRowLayout("continue_watching", [book]), "thumbnail");
    assert.equal(homeRowLayout("next_up", [book]), "thumbnail");
    assert.equal(homeRowLayout("recently_added", [{ type: "episode" }, book]), "poster");
});

test("Audiobooks is disabled by default and joins the bar only with app enablement, opt-in and a visible library", () => {
    assert.equal(AUDIOBOOKS_ENABLED, false);
    const video = [library("1", "movies"), library("2", "series")];
    const books = library("3", "audiobooks");
    const keys = (libraries: readonly UserLibrary[], show: boolean, enabled = AUDIOBOOKS_ENABLED): string[] => navigationRoots(null, libraries, false, show, enabled).map(root => root.key);
    assert.deepEqual(keys([...video, books], true), ["home", "movies", "series", "for_you", "calendar"], "app flag defaults to false");
    assert.deepEqual(keys([...video, books], true, true), ["home", "movies", "series", "audiobooks", "for_you", "calendar"]);
    assert.deepEqual(keys([...video, books], false, true), ["home", "movies", "series", "for_you", "calendar"]);
    assert.deepEqual(keys(video, true, true), ["home", "movies", "series", "for_you", "calendar"], "a server with no audiobook library gains no tab");
    assert.deepEqual(keys([library("4", "music"), books], true, true), ["home", "music", "audiobooks", "for_you", "calendar"]);
    assert.equal(navigationRoots(null, [books], false, true, true).find(root => root.key === "audiobooks")?.title, "Audiobooks");
    assert.deepEqual(navigationRoots(null, [books], false).map(root => root.key), ["home", "for_you", "calendar"], "off by default");
});

test("visibleLibraries drops audiobook libraries by default and keeps visible ones when opted in", () => {
    const libraries = [library("1", "movies"), library("3", "audiobooks"), library("5", "audiobooks")];
    assert.deepEqual(visibleLibraries(libraries, []).map(item => item.id), ["1"]);
    assert.deepEqual(visibleLibraries(libraries, ["5"], true).map(item => item.id), ["1", "3"]);
});

test("filterCatalogPage strips audiobook cards when disabled and adjusts counts accurately", () => {
    const movie = { ...card("movie"), id: "movie:1", title: "Arrival" };
    const book = card("audiobook");
    const first = filterCatalogPage({ items: [movie, book], nextCursor: "c2", total: 10, totalExact: true }, false);
    assert.deepEqual(first, { items: [movie], nextCursor: "c2", total: 9, totalExact: false });
    const last = filterCatalogPage({ items: [movie, book], nextCursor: undefined, total: 2, totalExact: true }, false);
    assert.deepEqual(last, { items: [movie], nextCursor: undefined, total: 1, totalExact: false });
    const untouched = { items: [movie], nextCursor: undefined, total: 1, totalExact: true };
    assert.equal(filterCatalogPage(untouched, false), untouched);
    assert.equal(filterCatalogPage(first, true), first);
});

test("Search All names no scope while audiobooks take part, and a video scope otherwise", () => {
    assert.equal(searchScope(undefined, true, true), undefined);
    assert.equal(searchScope(undefined, false, true), "video_with_episodes");
    assert.equal(searchScope(undefined, false, false), "video");
    assert.equal(searchScope("audiobook", false, true), "video_with_episodes");
    assert.equal(searchScope("audiobook", false, false), "video");
    assert.equal(searchScope("audiobook", true, true), "audiobook");
    assert.equal(searchScope("movie", true, true), "movie");
    assert.equal(searchScope("series", false, false), "series");
});

test("an audiobook library is scoped by its id alone, as Apple omits the type", () => {
    assert.deepEqual(libraryScope(library("3", "audiobooks")), { library_id: "3" });
    assert.deepEqual(libraryScope(library("1", "movies")), { library_id: "1", type: "movie" });
    const spec = operations.listCatalogItems({ q: "dune", type: undefined, limit: 60, cursor: undefined });
    assert.doesNotMatch(spec.path, /type=/);
});

test("audiobook libraries offer Apple's sort keys, in Apple's order", () => {
    assert.deepEqual(sortKeysFor("audiobooks").map(entry => [entry.key, translate(entry.name), entry.order]), [
        ["title", "Title", "asc"], ["added_at", "Date Added", "desc"], ["release_date", "Release Date", "desc"], ["year", "Year", "desc"],
        ["runtime", "Duration", "desc"], ["bitrate", "Bitrate", "desc"], ["progress", "Progress", "desc"], ["date_viewed", "Date Viewed", "desc"],
        ["plays", "Plays", "desc"], ["author", "Author", "asc"], ["narrator", "Narrator", "asc"], ["series", "Series", "asc"],
    ]);
});

test("Show Audiobooks ignores storage and .set when disabled, and preserves per-profile persistence when opted in", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); }, removeItem: (key: string) => { store.delete(key); } };
    store.set("silo.nav.showAudiobooks:a", "true");
    const gated = new ShowAudiobooks(storage, "silo.nav.showAudiobooks:a");
    assert.equal(gated.supported, false);
    assert.equal(gated.value, false);
    gated.set(false);
    assert.equal(store.get("silo.nav.showAudiobooks:a"), "true", "disabled gate does not touch saved preference");

    store.delete("silo.nav.showAudiobooks:a");
    gated.set(true);
    assert.equal(gated.value, false);
    assert.equal(store.has("silo.nav.showAudiobooks:a"), false);

    const first = new ShowAudiobooks(storage, "silo.nav.showAudiobooks:a", true);
    assert.equal(first.supported, true);
    assert.equal(first.value, false);
    first.set(true);
    assert.equal(new ShowAudiobooks(storage, "silo.nav.showAudiobooks:a", true).value, true);
    assert.equal(new ShowAudiobooks(storage, "silo.nav.showAudiobooks:b", true).value, false, "another profile is untouched");
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => undefined };
    const session = new ShowAudiobooks(broken, "x", true);
    session.set(true);
    assert.equal(session.value, true, "the choice holds for this run");
});

test("homeRows, browsableRows, shownRows and readPersonalPage filter audiobooks by default and preserve them when opted in", () => {
    const movie = { ...card("movie"), id: "movie:1", title: "Arrival" };
    const book = card("audiobook");
    const sections = [
        { id: "books", title: "Audiobooks", sectionType: "recently_added", items: [book] },
        { id: "mixed", title: "Recently Added", sectionType: "recently_added", items: [movie, book] },
    ];
    assert.deepEqual(homeRows(sections).map(row => row.cards.map(c => c.id)), [[], ["movie:1"]]);
    assert.deepEqual(homeRows(sections, true).map(row => row.cards.map(c => c.id)), [["audiobook:dune"], ["movie:1", "audiobook:dune"]]);

    const recRows = [
        { id: "books", title: "Audiobooks", sectionType: "recently_added", items: [book] },
        { id: "mixed", title: "For You", sectionType: "recently_added", items: [movie, book] },
    ];
    assert.deepEqual(browsableRows(recRows)?.map(row => row.id), ["mixed"]);
    assert.deepEqual(browsableRows(recRows, true)?.map(row => row.id), ["books", "mixed"]);
    const route = { kind: "for_you" as const, data: recRows, focus: undefined, failure: undefined, slow: false, stale: false };
    assert.deepEqual(shownRows(route)?.map(row => row.id), ["mixed"]);
    assert.deepEqual(shownRows(route, true)?.map(row => row.id), ["books", "mixed"]);

    const historyBody = { items: [wire("movie"), wire("audiobook")], page: { has_more: false }, total: 2, total_exact: true, window_cursor: "w" };
    assert.deepEqual(readPersonalPage("history", "movie", undefined).decode(historyBody).items.map(c => c.type), ["movie"]);
    assert.deepEqual(readPersonalPage("history", "movie", undefined, undefined, true).decode(historyBody).items.map(c => c.type), ["movie", "audiobook"]);

    const customSections = [
        { id: "books", title: "Audiobooks", sectionType: "recently_added", items: [book], totalCount: 1 },
        { id: "mixed", title: "Recently Added", sectionType: "recently_added", items: [movie, book], totalCount: 5 },
    ];
    assert.deepEqual(
        filterSectionCards(customSections).map(section => ({ id: section.id, items: section.items.map(c => c.id), totalCount: section.totalCount })),
        [
            { id: "books", items: [], totalCount: 0 },
            { id: "mixed", items: ["movie:1"], totalCount: 4 },
        ],
    );
    assert.equal(filterSectionCards(customSections, true), customSections);

    let rawHidden: readonly Card[] = [];
    const favHidden = readPersonalPage("favorites", "movie", undefined, items => { rawHidden = items; }).decode({ items: [{ content_id: "audiobook:dune", type: "audiobook", title: "Dune" }], page: { has_more: false } });
    assert.deepEqual(rawHidden, []);
    assert.deepEqual(favHidden.items, []);

    let rawOptedIn: readonly Card[] = [];
    const favOptedIn = readPersonalPage("favorites", "audiobook", undefined, items => { rawOptedIn = items; }, true).decode({ items: [{ content_id: "audiobook:dune", type: "audiobook", title: "Dune" }], page: { has_more: false } });
    assert.equal(rawOptedIn.length, 1);
    assert.equal(favOptedIn.items.length, 1);

    const watchHidden = readPersonalPage("watchlist", "movie", undefined).decode({ items: [wire("movie"), wire("audiobook")], page: { has_more: false } });
    assert.deepEqual(watchHidden.items.map(c => c.type), ["movie"]);
});
