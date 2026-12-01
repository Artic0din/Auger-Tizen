import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../src/api/errors.ts";
import type { RequestSpec } from "../../src/api/http.ts";
import type { UserLibrary } from "../../src/contracts/v2/catalog.ts";
import { CURATED_FALLBACK, loadAddRowCatalog, recipeGroups } from "../../src/ui/addRowCatalog.ts";
import { fixture } from "./support/fakeSilo.ts";

// silo-apple b4da090b HomeSectionsEditorModel.swift loadPickerCatalogIfNeeded and TVAddRowModal.recipesGrid.
const LIBRARIES: UserLibrary[] = [{ id: "1", name: "Movies", type: "movies", sortOrder: 1 }, { id: "2", name: "Shows", type: "series", sortOrder: 2 }];

function libraryCollections(libraryId: string, title: string): unknown {
    const admin = { id: "oscar", library_id: libraryId, library_ids: [libraryId], group_id: null, title, poster_url: "/p.jpg", item_count: 12, poster_is_collage: false };
    const shared = { id: "c2", title: "Family night", poster_url: "", item_count: 4, poster_is_collage: false };
    const mine = { id: "c1", title: "Rainy days", poster_url: "", item_count: 4, poster_is_collage: false };
    return { library_id: libraryId, collections: [admin], groups: [{ id: "g", name: "Mine", kind: "user_collections", sort_mode: "name_asc", sort_order: 0, collections: [mine, shared] }] };
}

/** Answers each read by path from `bodies`; a missing path fails as the server would. */
function caller(bodies: Record<string, unknown>, paths: string[] = []) {
    return <T>(spec: RequestSpec<T>): Promise<T> => {
        paths.push(spec.path);
        const body = bodies[spec.path];
        return body === undefined ? Promise.reject(new ApiError({ kind: "network" })) : Promise.resolve(spec.decode(body));
    };
}

test("Add Row reads recipes, the profile's collections and each visible library's collections", async () => {
    const paths: string[] = [];
    const catalog = await loadAddRowCatalog(caller({
        "/sections/recipes": fixture("list_section_recipes_ok"), "/collections": fixture("list_collections_ok"),
        "/library/1/collections": libraryCollections("1", "Oscar Winners"), "/library/2/collections": libraryCollections("2", "Oscar Winners"),
    }, paths), { kind: "home" }, LIBRARIES);
    assert.deepEqual(paths, ["/sections/recipes", "/collections", "/library/1/collections", "/library/2/collections"]);
    assert.deepEqual(catalog.recipes.map(group => [group.title, group.cards.map(card => [card.entry.key, card.entry.sectionType, card.entry.config])]), [
        ["Moods & Discovery", [["cozy", "mood", { genres: ["comedy"], mood: "cozy" }], ["bare", "mood", undefined]]],
    ], "a recipe without presets offers nothing, and an empty default config is none");
    assert.deepEqual(catalog.personal.map(card => [card.entry.key, card.entry.title, card.subtitle]), [["user:c1", "Rainy days", "4 items"], ["user:c2", "Family night", "4 items"]]);
    assert.deepEqual(catalog.server.map(card => [card.entry.key, card.entry.isUserCollection, card.subtitle]), [["lib:oscar", false, "Movies · 12 items"]],
        "each collection once, and the profile's own personal collections only under Your Collections");
    assert.deepEqual([catalog.personalError, catalog.serverError], [undefined, undefined]);
});

test("a library page offers only its library's collections, with household-shared personal ones saved as personal", async () => {
    const paths: string[] = [];
    const catalog = await loadAddRowCatalog(caller({ "/sections/recipes": { categories: [] }, "/collections": { items: [], groups: [] }, "/library/2/collections": libraryCollections("2", "Emmy Winners") }, paths), { kind: "library", libraryId: "2" }, LIBRARIES);
    assert.deepEqual(paths, ["/sections/recipes", "/collections", "/library/2/collections"]);
    assert.deepEqual(catalog.server.map(card => [card.entry.key, card.entry.isUserCollection, card.subtitle]), [
        ["lib:oscar", false, "Shows · 12 items"], ["user:c2", true, "Shows · 4 items"], ["user:c1", true, "Shows · 4 items"],
    ], "sorted by title");
    assert.deepEqual(catalog.recipes, recipeGroups(CURATED_FALLBACK), "an empty catalog falls back to Apple's curated recipes");
});

test("each source fails alone: recipes fall back, and the collection tabs carry their errors", async () => {
    const catalog = await loadAddRowCatalog(caller({ "/library/1/collections": libraryCollections("1", "Oscar Winners") }), { kind: "home" }, LIBRARIES);
    assert.deepEqual(catalog.recipes.map(group => group.title), ["Keep Watching", "What's New", "Popular", "For You"]);
    assert.deepEqual(catalog.recipes[0]?.cards.map(card => card.entry.key), ["continue_watching", "watchlist", "favorites"], "Next Up is left to Next Up Mode");
    assert.deepEqual(catalog.personal, []);
    assert.equal(typeof catalog.personalError, "string");
    assert.deepEqual(catalog.server.map(card => card.entry.key), ["user:c2", "lib:oscar", "user:c1"], "the libraries that answered stay listed");
    assert.equal(typeof catalog.serverError, "string");
});
