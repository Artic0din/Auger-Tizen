import {
    decodeProfileSectionSettings,
    decodeRecipeCatalog,
    decodeSectionOverrides,
    encodeSectionOverrides,
    HOME_SCOPE,
    type ProfileSectionSetting,
    type ProfileSectionsScope,
    type RecipeCatalog,
    type SectionOverride,
} from "../contracts/v2/profileSections.ts";
import type { RequestSpec } from "./http.ts";

function scopeQuery(scope: ProfileSectionsScope): string {
    return scope.kind === "home" ? "?scope=home" : `?scope=library&library_id=${encodeURIComponent(scope.libraryId)}`;
}

/** All five are profile-scoped: send them through session.call with profileScoped. */
export const profileSectionOperations = {
    getProfileSectionSettings: (scope: ProfileSectionsScope = HOME_SCOPE): RequestSpec<ProfileSectionSetting[]> => ({
        method: "GET", path: `/profile/sections/settings${scopeQuery(scope)}`, retry: "safe", decode: decodeProfileSectionSettings,
    }),
    listProfileSectionOverrides: (scope: ProfileSectionsScope = HOME_SCOPE): RequestSpec<SectionOverride[]> => ({
        method: "GET", path: `/profile/sections${scopeQuery(scope)}`, retry: "safe", decode: decodeSectionOverrides,
    }),
    replaceProfileSectionOverrides: (overrides: readonly SectionOverride[], scope: ProfileSectionsScope = HOME_SCOPE): RequestSpec<undefined> => ({
        method: "PUT", path: `/profile/sections${scopeQuery(scope)}`, retry: "never", replayAfterRefresh: false, body: encodeSectionOverrides(overrides), decode: () => undefined,
    }),
    resetProfileSectionOverrides: (scope: ProfileSectionsScope = HOME_SCOPE): RequestSpec<undefined> => ({
        method: "DELETE", path: `/profile/sections${scopeQuery(scope)}`, retry: "never", replayAfterRefresh: false, decode: () => undefined,
    }),
    listSectionRecipes: (): RequestSpec<RecipeCatalog> => ({
        method: "GET", path: "/sections/recipes", retry: "safe", decode: decodeRecipeCatalog,
    }),
};
