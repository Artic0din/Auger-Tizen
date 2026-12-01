import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { operations } from "../../src/api/operations.ts";
import { displayTitle, type SectionOverride } from "../../src/contracts/v2/profileSections.ts";
import { decodeProblem, WireError } from "../../src/contracts/v2/wire.ts";

// silo-apple b4da090b APIv2ProfileSectionModels.swift and APIv2Client+ProfileSections.swift; fixtures from silo-server cc851494.
function fixture(name: string): unknown {
    return JSON.parse(readFileSync(new URL(`../../src/contracts/v2/fixtures/${name}.json`, import.meta.url), "utf8"));
}

function wirePath(run: () => unknown): string {
    try {
        run();
    } catch (error) {
        if (error instanceof WireError) return error.path;
        throw error;
    }
    assert.fail("expected a WireError");
}

/** What the transport sends: JSON.stringify drops undefined members. */
function sent(body: unknown): unknown {
    return JSON.parse(JSON.stringify(body));
}

const settings = operations.getProfileSectionSettings().decode;
const overrides = operations.listProfileSectionOverrides().decode;
const recipes = operations.listSectionRecipes().decode;

test("the settings fixture decodes every row, keeping config keys as sent", () => {
    assert.deepEqual(settings(fixture("get_profile_section_settings_ok")), [
        {
            id: "s-continue", sectionType: "continue_watching", title: "Keep watching", defaultTitle: "Continue Watching",
            titleKey: undefined, titleArgs: undefined, defaultTitleKey: undefined, defaultTitleArgs: undefined,
            featured: false, itemLimit: 20, hidden: true, isCustom: false, customized: true, position: 0, config: undefined,
        },
        {
            id: "u-gems", sectionType: "hidden_gems", title: "Hidden gems", defaultTitle: "",
            titleKey: undefined, titleArgs: undefined, defaultTitleKey: undefined, defaultTitleArgs: undefined,
            featured: false, itemLimit: 12, hidden: false, isCustom: true, customized: false, position: 1, config: { library_ids: [3] },
        },
    ]);
});

test("a settings row carries the server's title keys and their placeholder values", () => {
    const [row] = settings({ items: [{
        id: "s-1", section_type: "recently_added", title: "Recently Added in Movies", default_title: "Recently Added in Movies",
        title_key: "home.section.recentlyAddedIn", title_args: { library: "Movies" },
        default_title_key: "home.section.recentlyAddedIn", default_title_args: { library: "Movies" },
        featured: true, item_limit: 30, hidden: false, is_custom: false, customized: false, position: 4, config: {},
    }] });
    assert.equal(row?.titleKey, "home.section.recentlyAddedIn");
    assert.deepEqual(row?.titleArgs, { library: "Movies" });
    assert.equal(row?.defaultTitleKey, "home.section.recentlyAddedIn");
    assert.deepEqual(row?.defaultTitleArgs, { library: "Movies" });
    assert.deepEqual(row?.config, {});
});

test("a settings list with an empty or repeated id is refused, as Apple's incompleteHomeLayout", () => {
    const row = { id: "s-1", section_type: "a", title: "A", default_title: "A", featured: false, item_limit: 20, hidden: false, is_custom: false, customized: false, position: 0 };
    assert.equal(wirePath(() => settings({ items: [{ ...row, id: "" }] })), "profile_section_settings.items[0].id");
    assert.equal(wirePath(() => settings({ items: [row, { ...row, position: 1 }] })), "profile_section_settings.items[1].id");
});

test("a malformed consumed member fails at its path", () => {
    const settingsBody = fixture("get_profile_section_settings_ok") as { items: Record<string, unknown>[] };
    assert.equal(wirePath(() => settings({ items: [{ ...settingsBody.items[0], hidden: "yes" }] })), "profile_section_settings.items[0].hidden");
    assert.equal(wirePath(() => settings({ items: [{ ...settingsBody.items[0], config: [3] }] })), "profile_section_settings.items[0].config");
    const overrideBody = fixture("list_profile_section_overrides_ok") as { items: Record<string, unknown>[] };
    assert.equal(wirePath(() => overrides({ items: [{ ...overrideBody.items[0], position: "2" }] })), "section_overrides.items[0].position");
    assert.equal(wirePath(() => overrides({ items: [{ ...overrideBody.items[1], featured: 1 }] })), "section_overrides.items[0].featured");
    assert.equal(wirePath(() => recipes({ categories: [{ category: "c", recipes: [{ type: "t", category: "c", presets: [{ key: "k", display_name: "K", icon: 1 }] }] }] })), "recipe_catalog.categories[0].recipes[0].presets[0].icon");
    assert.equal(wirePath(() => recipes({ categories: null })), "recipe_catalog.categories");
});

test("the overrides fixture decodes without the read-only timestamps", () => {
    assert.deepEqual(overrides(fixture("list_profile_section_overrides_ok")), [
        {
            id: "o-1", sectionId: "s-continue", position: 2, hidden: true, removed: false, sectionType: "", title: "Keep watching",
            featured: false, itemLimit: 10, isUserAdded: false, userSectionType: "", userTitle: "", config: undefined, userConfig: undefined,
        },
        {
            id: "o-2", sectionId: "", position: null, hidden: false, removed: false, sectionType: "", title: "",
            featured: null, itemLimit: null, isUserAdded: true, userSectionType: "hidden_gems", userTitle: "Hidden gems", config: undefined, userConfig: { library_ids: [3] },
        },
    ]);
});

test("the recipes fixture decodes, a recipe with no presets included", () => {
    assert.deepEqual(recipes(fixture("list_section_recipes_ok")), {
        categories: [
            { category: "library_staples", recipes: [{ type: "recently_added", category: "library_staples", presets: [], avoidDuplicates: true, supportsRotation: false, adminOnly: false }] },
            { category: "mood", recipes: [{
                type: "mood", category: "mood", avoidDuplicates: false, supportsRotation: true, adminOnly: false,
                presets: [
                    { key: "cozy", displayName: "Cozy night in", icon: "moon", descriptionShort: "Warm and gentle", descriptionLong: "", defaultParams: { genres: ["comedy"], mood: "cozy" } },
                    { key: "bare", displayName: "Bare", icon: "dot", descriptionShort: "No params", descriptionLong: "", defaultParams: {} },
                ],
            }] },
        ],
    });
});

test("missing optional recipe members take Apple's defaults", () => {
    assert.deepEqual(recipes({ categories: [{ category: "admin", recipes: [
        { type: "admin_curated_list", category: "admin", admin_only: true, presets: [{ key: "k", display_name: "K" }] },
        { type: "custom_filter", category: "admin" },
    ] }] }).categories[0]?.recipes, [
        { type: "admin_curated_list", category: "admin", avoidDuplicates: false, supportsRotation: false, adminOnly: true,
            presets: [{ key: "k", displayName: "K", icon: "", descriptionShort: "", descriptionLong: "", defaultParams: {} }] },
        { type: "custom_filter", category: "admin", presets: [], avoidDuplicates: false, supportsRotation: false, adminOnly: false },
    ]);
});

test("a row's display title falls back to the admin's title, then the recipe name", () => {
    assert.equal(displayTitle({ title: "  Mine ", defaultTitle: "Admin", sectionType: "continue_watching" }), "Mine");
    assert.equal(displayTitle({ title: " ", defaultTitle: " Admin ", sectionType: "continue_watching" }), "Admin");
    assert.equal(displayTitle({ title: "", defaultTitle: "", sectionType: "continue_WATCHING_now" }), "Continue Watching Now");
});

test("the scope reads as scope=home or scope=library with its library id", () => {
    assert.equal(operations.getProfileSectionSettings().path, "/profile/sections/settings?scope=home");
    assert.equal(operations.getProfileSectionSettings({ kind: "library", libraryId: "7" }).path, "/profile/sections/settings?scope=library&library_id=7");
    assert.equal(operations.listProfileSectionOverrides({ kind: "home" }).path, "/profile/sections?scope=home");
    assert.equal(operations.resetProfileSectionOverrides({ kind: "library", libraryId: "a b" }).path, "/profile/sections?scope=library&library_id=a%20b");
    assert.equal(decodeProblem(fixture("list_profile_section_overrides_library_id_required")).errors[0]?.location, "query.library_id");
});

test("reads are safe; the replace and reset writes are never resent", () => {
    const library = { kind: "library", libraryId: "7" } as const;
    const specs = [
        operations.getProfileSectionSettings(), operations.listProfileSectionOverrides(), operations.listSectionRecipes(),
        operations.replaceProfileSectionOverrides([], library), operations.resetProfileSectionOverrides(library),
    ];
    assert.deepEqual(specs.map(spec => [spec.method, spec.path, spec.retry]), [
        ["GET", "/profile/sections/settings?scope=home", "safe"],
        ["GET", "/profile/sections?scope=home", "safe"],
        ["GET", "/sections/recipes", "safe"],
        ["PUT", "/profile/sections?scope=library&library_id=7", "never"],
        ["DELETE", "/profile/sections?scope=library&library_id=7", "never"],
    ]);
    assert.equal(operations.replaceProfileSectionOverrides([]).decode(undefined), undefined);
    assert.equal(operations.resetProfileSectionOverrides().decode(undefined), undefined);
});

test("a profile-built row is sent without section_id or config, with its user_config", () => {
    const row: SectionOverride = {
        id: "custom-1", sectionId: "", position: 0, hidden: false, removed: false, sectionType: "", title: "",
        featured: true, itemLimit: 15, isUserAdded: true, userSectionType: "mood_collection", userTitle: "Date Night",
        userConfig: { mood: "date_night" },
    };
    assert.equal(JSON.stringify(operations.replaceProfileSectionOverrides([row]).body),
        '{"overrides":[{"id":"custom-1","position":0,"hidden":false,"removed":false,"section_type":"","title":"","featured":true,"item_limit":15,"is_user_added":true,"user_section_type":"mood_collection","user_title":"Date Night","user_config":{"mood":"date_night"}}]}');
});

test("an admin row is sent with its section_id, null keeping the admin values, and an explicitly empty config", () => {
    const row: SectionOverride = {
        id: "ovr-1", sectionId: "sec-a", position: null, hidden: true, removed: false, sectionType: "", title: "",
        featured: null, itemLimit: null, isUserAdded: false, userSectionType: "", userTitle: "", config: {},
    };
    assert.deepEqual(sent(operations.replaceProfileSectionOverrides([row]).body), { overrides: [{
        id: "ovr-1", section_id: "sec-a", position: null, hidden: true, removed: false, section_type: "", title: "",
        featured: null, item_limit: null, is_user_added: false, user_section_type: "", user_title: "", config: {},
    }] });
});

test("overrides read back are sent without the read-only timestamps and never with a null hidden", () => {
    const body = sent(operations.replaceProfileSectionOverrides(overrides(fixture("list_profile_section_overrides_ok"))).body) as { overrides: Record<string, unknown>[] };
    for (const override of body.overrides) {
        assert.equal("created_at" in override, false);
        assert.equal("updated_at" in override, false);
        assert.equal(typeof override.hidden, "boolean");
    }
    assert.equal(decodeProblem(fixture("replace_profile_section_overrides_null_not_clearable")).errors[0]?.location, "body.overrides[0].hidden");
    assert.deepEqual(body.overrides[1], { id: "o-2", position: null, hidden: false, removed: false, section_type: "", title: "", featured: null, item_limit: null, is_user_added: true, user_section_type: "hidden_gems", user_title: "Hidden gems", user_config: { library_ids: [3] } });
});
