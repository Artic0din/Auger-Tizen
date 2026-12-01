// silo-apple b4da090b: APIv2ProfileSectionModels.swift, APIv2Client+ProfileSections.swift.
// A section `config` belongs to its recipe, so it is kept as the server sent it, keys untouched.

import type { JsonBody, JsonValue } from "../../api/http.ts";
import { titleArguments } from "./catalog.ts";
import { boolean, integer, nonEmptyString, object, string, WireError } from "./wire.ts";

type WireObject = { readonly [key: string]: unknown };

/** Which page's layout is read or saved. The API names a library by its string id, as `UserLibrary.id`. */
export type ProfileSectionsScope = { readonly kind: "home" } | { readonly kind: "library"; readonly libraryId: string };

export const HOME_SCOPE: ProfileSectionsScope = { kind: "home" };

/** A recipe's config object; absent means none, `{}` an explicitly empty one. */
export type SectionConfig = { readonly [key: string]: JsonValue };

/** `ProfileSectionSetting`: one row as the profile sees it, hidden rows included. `id` is the admin section id, or for a row the profile built (`isCustom`) its override's id. */
export interface ProfileSectionSetting {
    readonly id: string;
    readonly sectionType: string;
    readonly title: string;
    readonly defaultTitle: string;
    /** The catalog key of `title` while it is the server's own text, with its placeholder values, as `HomeSection.titleKey`. */
    readonly titleKey?: string | undefined;
    readonly titleArgs?: Readonly<Record<string, string>> | undefined;
    readonly defaultTitleKey?: string | undefined;
    readonly defaultTitleArgs?: Readonly<Record<string, string>> | undefined;
    readonly featured: boolean;
    readonly itemLimit: number;
    readonly hidden: boolean;
    readonly isCustom: boolean;
    readonly customized: boolean;
    readonly position: number;
    readonly config?: SectionConfig | undefined;
}

/** `SectionOverride` as read and `SectionOverrideWrite` as sent. The read-only timestamps are never decoded, so they are never sent back. */
export interface SectionOverride {
    readonly id: string;
    /** The admin section this customizes; empty for a profile-built row. */
    readonly sectionId: string;
    /** Null keeps the admin order. */
    readonly position: number | null;
    readonly hidden: boolean;
    readonly removed: boolean;
    readonly sectionType: string;
    readonly title: string;
    readonly featured: boolean | null;
    readonly itemLimit: number | null;
    readonly isUserAdded: boolean;
    readonly userSectionType: string;
    readonly userTitle: string;
    readonly config?: SectionConfig | undefined;
    readonly userConfig?: SectionConfig | undefined;
}

export interface RecipePreset {
    readonly key: string;
    readonly displayName: string;
    readonly icon: string;
    readonly descriptionShort: string;
    readonly descriptionLong: string;
    readonly defaultParams: SectionConfig;
}

export interface RecipeDefinition {
    readonly type: string;
    readonly category: string;
    readonly presets: readonly RecipePreset[];
    readonly avoidDuplicates: boolean;
    readonly supportsRotation: boolean;
    readonly adminOnly: boolean;
}

export interface RecipeCatalog {
    readonly categories: readonly { readonly category: string; readonly recipes: readonly RecipeDefinition[] }[];
}

/** Apple's `displayTitle`: the title, else the admin's title, else the recipe name spelled out. */
export function displayTitle(row: Pick<ProfileSectionSetting, "title" | "defaultTitle" | "sectionType">): string {
    return row.title.trim() || row.defaultTitle.trim()
        || row.sectionType.replaceAll("_", " ").replace(/\S+/g, word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase());
}

function array(obj: WireObject, key: string, path: string): unknown[] {
    const value = obj[key];
    if (!Array.isArray(value)) throw new WireError(`${path}.${key}`, "an array");
    return value;
}

function optional<T, F>(obj: WireObject, key: string, path: string, read: (obj: WireObject, key: string, path: string) => T, fallback: F): T | F {
    return obj[key] === undefined || obj[key] === null ? fallback : read(obj, key, path);
}

function config(obj: WireObject, key: string, path: string): SectionConfig {
    return object(obj[key], `${path}.${key}`) as SectionConfig;
}

function decodeSetting(value: unknown, path: string): ProfileSectionSetting {
    const obj = object(value, path);
    return {
        id: nonEmptyString(obj, "id", path),
        sectionType: string(obj, "section_type", path),
        title: string(obj, "title", path),
        defaultTitle: string(obj, "default_title", path),
        titleKey: typeof obj.title_key === "string" ? obj.title_key : undefined,
        titleArgs: titleArguments(obj.title_args),
        defaultTitleKey: typeof obj.default_title_key === "string" ? obj.default_title_key : undefined,
        defaultTitleArgs: titleArguments(obj.default_title_args),
        featured: boolean(obj, "featured", path),
        itemLimit: integer(obj, "item_limit", path),
        hidden: boolean(obj, "hidden", path),
        isCustom: boolean(obj, "is_custom", path),
        customized: boolean(obj, "customized", path),
        position: integer(obj, "position", path),
        config: optional(obj, "config", path, config, undefined),
    };
}

/** `getProfileSectionSettings`. An empty or repeated id is refused, as Apple's `incompleteHomeLayout`: the editor keys every row by it. */
export function decodeProfileSectionSettings(value: unknown): ProfileSectionSetting[] {
    const path = "profile_section_settings";
    const seen = new Set<string>();
    return array(object(value, path), "items", path).map((entry, index) => {
        const row = decodeSetting(entry, `${path}.items[${index}]`);
        if (seen.has(row.id)) throw new WireError(`${path}.items[${index}].id`, "a unique id");
        seen.add(row.id);
        return row;
    });
}

function decodeOverride(value: unknown, path: string): SectionOverride {
    const obj = object(value, path);
    return {
        id: string(obj, "id", path),
        sectionId: string(obj, "section_id", path),
        position: optional(obj, "position", path, integer, null),
        hidden: boolean(obj, "hidden", path),
        removed: boolean(obj, "removed", path),
        sectionType: string(obj, "section_type", path),
        title: string(obj, "title", path),
        featured: optional(obj, "featured", path, boolean, null),
        itemLimit: optional(obj, "item_limit", path, integer, null),
        isUserAdded: boolean(obj, "is_user_added", path),
        userSectionType: string(obj, "user_section_type", path),
        userTitle: string(obj, "user_title", path),
        config: optional(obj, "config", path, config, undefined),
        userConfig: optional(obj, "user_config", path, config, undefined),
    };
}

/** `listProfileSectionOverrides`. */
export function decodeSectionOverrides(value: unknown): SectionOverride[] {
    const path = "section_overrides";
    return array(object(value, path), "items", path).map((entry, index) => decodeOverride(entry, `${path}.items[${index}]`));
}

/** The `replaceProfileSectionOverrides` body: only `SectionOverrideWrite` members, which rejects unknown ones. Apple's `encode(to:)`: no empty `section_id`, and no config member when none is saved, because `{}` saves an explicitly empty one. */
export function encodeSectionOverrides(overrides: readonly SectionOverride[]): JsonBody {
    return {
        overrides: overrides.map(override => ({
            id: override.id,
            section_id: override.sectionId === "" ? undefined : override.sectionId,
            position: override.position,
            hidden: override.hidden,
            removed: override.removed,
            section_type: override.sectionType,
            title: override.title,
            featured: override.featured,
            item_limit: override.itemLimit,
            is_user_added: override.isUserAdded,
            user_section_type: override.userSectionType,
            user_title: override.userTitle,
            config: override.config,
            user_config: override.userConfig,
        })),
    };
}

function decodePreset(value: unknown, path: string): RecipePreset {
    const obj = object(value, path);
    return {
        key: string(obj, "key", path),
        displayName: string(obj, "display_name", path),
        icon: optional(obj, "icon", path, string, ""),
        descriptionShort: optional(obj, "description_short", path, string, ""),
        descriptionLong: optional(obj, "description_long", path, string, ""),
        defaultParams: optional(obj, "default_params", path, config, {}),
    };
}

function decodeRecipe(value: unknown, path: string): RecipeDefinition {
    const obj = object(value, path);
    return {
        type: string(obj, "type", path),
        category: string(obj, "category", path),
        presets: optional(obj, "presets", path, array, []).map((entry, index) => decodePreset(entry, `${path}.presets[${index}]`)),
        avoidDuplicates: optional(obj, "avoid_duplicates", path, boolean, false),
        supportsRotation: optional(obj, "supports_rotation", path, boolean, false),
        adminOnly: optional(obj, "admin_only", path, boolean, false),
    };
}

/** `listSectionRecipes`. */
export function decodeRecipeCatalog(value: unknown): RecipeCatalog {
    const path = "recipe_catalog";
    return {
        categories: array(object(value, path), "categories", path).map((entry, index) => {
            const categoryPath = `${path}.categories[${index}]`;
            const obj = object(entry, categoryPath);
            return {
                category: string(obj, "category", categoryPath),
                recipes: array(obj, "recipes", categoryPath).map((recipe, recipeIndex) => decodeRecipe(recipe, `${categoryPath}.recipes[${recipeIndex}]`)),
            };
        }),
    };
}
