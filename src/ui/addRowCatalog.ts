// silo-apple b4da090b HomeSectionsEditorModel.swift `loadPickerCatalogIfNeeded`, TVHomeCustomizeOverlay.swift `TVAddRowModal`
// (recipesGrid) and APIv2ProfileSectionModels.swift (`curatedFallback`, `SectionRecipePresentation.categoryTitle`), AGPL-3.0-or-later.

import { discoveryOperations } from "../api/discoveryOperations.ts";
import type { RequestSpec } from "../api/http.ts";
import { profileSectionOperations } from "../api/profileSectionOperations.ts";
import type { UserLibrary } from "../contracts/v2/catalog.ts";
import type { ProfileSectionsScope, RecipeCatalog, RecipeDefinition, RecipePreset } from "../contracts/v2/profileSections.ts";
import { groupedCount } from "../i18n/format.ts";
import { translate, type MessageKey } from "../i18n/translate.ts";
import { errorMessage, errorState } from "./errorState.ts";
import type { AddRowEntry } from "./rowsEditorState.ts";

/** A recipe preset as Add Row draws it. */
export interface RecipeCard {
    readonly entry: Extract<AddRowEntry, { kind: "recipe" }>;
    readonly description: string;
}

/** A personal or server collection as Add Row draws it. */
export interface CollectionCard {
    readonly entry: Extract<AddRowEntry, { kind: "collection" }>;
    readonly subtitle: string | undefined;
    readonly posterUrl: string;
    readonly posterThumbhash: string | undefined;
}

export interface AddRowCatalog {
    readonly recipes: readonly { readonly title: string; readonly cards: readonly RecipeCard[] }[];
    readonly personal: readonly CollectionCard[];
    readonly personalError: string | undefined;
    readonly server: readonly CollectionCard[];
    readonly serverError: string | undefined;
}

/** Recipes Add Row leaves out: collection rows come from the collection tabs, and Next Up follows the Next Up Mode option. */
const LEFT_OUT = new Set(["collection", "collection_posters", "custom_filter", "next_up"]);
const GROUP_ORDER: readonly MessageKey[] = ["home.addRow.groupKeepWatching", "home.addRow.groupWhatsNew", "home.addRow.groupPopular", "home.addRow.groupForYou", "home.addRow.groupMoodsDiscovery"];

/** Reads the three sources at once; each fails alone, and failed recipes fall back to Apple's curated set. */
export async function loadAddRowCatalog(call: <T>(spec: RequestSpec<T>) => Promise<T>, scope: ProfileSectionsScope, libraries: readonly UserLibrary[]): Promise<AddRowCatalog> {
    const shown = scope.kind === "library" ? libraries.filter(library => library.id === scope.libraryId) : libraries;
    const [recipes, personal, ...server] = await Promise.allSettled([
        call(profileSectionOperations.listSectionRecipes()),
        call(discoveryOperations.listCollections()),
        ...shown.map(library => call(discoveryOperations.getLibraryCollections(library.id)).then(collections => ({ library, collections }))),
    ]);
    const catalog = recipes.status === "fulfilled" && recipes.value.categories.length > 0 ? recipes.value : CURATED_FALLBACK;
    const own = personal.status === "fulfilled" ? personal.value : [];
    const ownIds = new Set(own.map(collection => collection.id));
    const seen = new Set<string>();
    const serverCards: CollectionCard[] = [];
    let serverFailure: unknown;
    for (const result of server) {
        if (result.status === "rejected") { serverFailure ??= result.reason; continue; }
        const { library, collections } = result.value;
        const personalGroups = new Set(collections.groups.filter(group => group.kind === "user_collections").map(group => group.id));
        // A household-shared personal collection shows in a library's personal groups and saves as `user_collection_id`.
        const choices = [
            ...collections.collections.map(collection => ({ collection, isUser: false })),
            ...collections.groups.filter(group => personalGroups.has(group.id)).flatMap(group => group.collections.map(collection => ({ collection, isUser: true }))),
        ];
        for (const { collection, isUser } of choices) {
            const key = `${isUser ? "user" : "lib"}:${collection.id}`;
            if ((isUser && ownIds.has(collection.id)) || seen.has(key)) continue;
            seen.add(key);
            const count = collection.itemCount > 0 ? itemCount(collection.itemCount) : undefined;
            serverCards.push({
                entry: { kind: "collection", key, collectionId: collection.id, title: collection.title, isUserCollection: isUser },
                subtitle: count === undefined ? library.name : `${library.name} · ${count}`, posterUrl: collection.posterUrl, posterThumbhash: collection.posterThumbhash,
            });
        }
    }
    serverCards.sort((a, b) => a.entry.title.localeCompare(b.entry.title, undefined, { sensitivity: "base" }));
    return {
        recipes: recipeGroups(catalog),
        personal: own.map(collection => ({
            entry: { kind: "collection", key: `user:${collection.id}`, collectionId: collection.id, title: collection.name, isUserCollection: true },
            subtitle: itemCount(collection.itemCount), posterUrl: collection.posterUrl, posterThumbhash: collection.posterThumbhash,
        })),
        personalError: personal.status === "rejected" ? errorMessage(errorState(personal.reason)) : undefined,
        server: serverCards,
        serverError: serverFailure === undefined ? undefined : errorMessage(errorState(serverFailure)),
    };
}

/** `recipesGrid`: presets grouped by category title, Apple's groups first, each preset once. */
export function recipeGroups(catalog: RecipeCatalog): AddRowCatalog["recipes"] {
    const buckets = new Map<string, RecipeCard[]>();
    const seen = new Set<string>();
    for (const category of catalog.categories) {
        const title = categoryTitle(category.category);
        for (const recipe of category.recipes) {
            if (recipe.adminOnly || LEFT_OUT.has(recipe.type)) continue;
            for (const preset of recipe.presets) {
                if (seen.has(preset.key)) continue;
                seen.add(preset.key);
                const config = Object.keys(preset.defaultParams).length > 0 ? preset.defaultParams : undefined;
                const cards = buckets.get(title) ?? [];
                cards.push({ entry: { kind: "recipe", key: preset.key, sectionType: recipe.type, title: preset.displayName, config }, description: preset.descriptionShort });
                buckets.set(title, cards);
            }
        }
    }
    const ordered = GROUP_ORDER.map(key => translate(key)).filter(title => buckets.has(title));
    const others = [...buckets.keys()].filter(title => !ordered.includes(title)).sort();
    return [...ordered, ...others].map(title => ({ title, cards: buckets.get(title) ?? [] }));
}

/** `SectionRecipePresentation.categoryTitle`. */
export function categoryTitle(category: string): string {
    switch (category.toLowerCase()) {
        case "keep_watching": case "personal": case "watch_activity": return translate("home.addRow.groupKeepWatching");
        case "whats_new": case "library_staples": case "new": case "fresh": return translate("home.addRow.groupWhatsNew");
        case "popular": case "trending": case "community": case "social": return translate("home.addRow.groupPopular");
        case "for_you": case "personalized": case "recommendations": return translate("home.addRow.groupForYou");
        case "moods": case "mood": case "discovery": case "curated": case "seasonal": case "editorial": return translate("home.addRow.groupMoodsDiscovery");
        case "hand_picked": return translate("home.addRow.sectionYourCollections");
        default: return category.replaceAll("_", " ").replace(/\S+/g, word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
    }
}

function itemCount(count: number): string {
    return translate("collections.itemCount", { count, count_text: groupedCount(count) });
}

function preset(key: string, displayName: string, descriptionShort: string): RecipePreset {
    return { key, displayName, icon: "", descriptionShort, descriptionLong: "", defaultParams: {} };
}

function recipe(type: string, category: string, displayName: string, description: string): RecipeDefinition {
    return { type, category, presets: [preset(type, displayName, description)], avoidDuplicates: false, supportsRotation: false, adminOnly: false };
}

/** `APIv2RecipeCatalog.curatedFallback`: Apple's built-in recipes when `/sections/recipes` cannot be read. Its text is Apple's own English. */
export const CURATED_FALLBACK: RecipeCatalog = { categories: [
    { category: "keep_watching", recipes: [
        recipe("continue_watching", "keep_watching", "Continue Watching", "Pick up movies and episodes where you left off."),
        recipe("next_up", "keep_watching", "Next Up", "The next unwatched episode for series you're watching."),
        recipe("watchlist", "keep_watching", "My Watchlist", "Titles you saved to watch later."),
        recipe("favorites", "keep_watching", "Favorites", "Movies and shows you've hearted."),
    ] },
    { category: "whats_new", recipes: [
        recipe("recently_added", "whats_new", "Recently Added", "Newest additions across your libraries."),
        recipe("recently_released", "whats_new", "Recently Released", "Fresh theatrical and streaming releases in your library."),
    ] },
    { category: "popular", recipes: [
        recipe("trending_on_server", "popular", "Trending on Server", "What people on this server are watching right now."),
        recipe("most_watched", "popular", "Most Watched", "All-time favorites with the most plays on this server."),
    ] },
    { category: "for_you", recipes: [
        recipe("recommended_for_you", "for_you", "Recommended for You", "Tailored picks based on your watch history."),
        recipe("because_you_watched", "for_you", "Because You Watched", "Similar titles inspired by something you recently enjoyed."),
    ] },
] };
