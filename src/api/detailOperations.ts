// Details-only native v2 operations; source and retry classifications match contracts/v2/SOURCE.
import type { RequestSpec } from "./http.ts";
import { decodeCatalogCollection, decodeCatalogPage, decodeResumePosition } from "../contracts/v2/catalog.ts";
import { decodeMembership, decodePerson, decodePeople, decodePersonalCapability } from "../contracts/v2/details.ts";
import type { BrowseScope, TextSearchScope } from "./operations.ts";
import { object, string, WireError } from "../contracts/v2/wire.ts";
import { decodeTrailerRefresh } from "../contracts/v2/trailers.ts";

/** TVSimilarRail's `limit: 12`. */
export const RELATED_LIMIT = 12;

export type PersonalAction = "watchlist" | "favorites" | "watched";

/**
 * Apple HomeDismissal: an in-progress card is dismissed against its exact `progress_updated_at`, so playing it again
 * brings it back; a Next Up episode has no progress row and is dismissed on `next_up` by its series.
 */
export type HomeDismissal = { readonly surface: "continue_watching"; readonly progressUpdatedAt: string } | { readonly surface: "next_up"; readonly seriesId: string };

export const detailOperations = {
    refreshTrailers: (id: string): RequestSpec<ReturnType<typeof decodeTrailerRefresh>> => ({ method: "POST", path: `/catalog/items/${encodeURIComponent(id)}/trailers/refresh`, retry: "never", replayAfterRefresh: false, decode: decodeTrailerRefresh }),
    people: (query: string, scope: BrowseScope | TextSearchScope | "audiobook" | undefined): RequestSpec<ReturnType<typeof decodePeople>> => ({ method: "GET", path: `/catalog/people?q=${encodeURIComponent(query)}${scope === undefined ? "" : `&media_scope=${scope}`}&limit=20`, retry: "safe", decode: decodePeople }),
    resumePosition: (id: string, fileId: string): RequestSpec<ReturnType<typeof decodeResumePosition>> => ({
        method: "GET", path: `/watch/${encodeURIComponent(id)}?file_id=${encodeURIComponent(fileId)}`, retry: "safe",
        decode: value => decodeResumePosition(value, id, fileId),
    }),
    person: (id: string): RequestSpec<ReturnType<typeof decodePerson>> => ({ method: "GET", path: `/catalog/people/${encodeURIComponent(id)}`, retry: "safe", decode: value => {
        const person = decodePerson(value);
        if (person.id !== id) throw new WireError("person.id", "the requested person");
        return person;
    } }),
    refreshPerson: (id: string): RequestSpec<undefined> => ({ method: "POST", path: `/catalog/people/${encodeURIComponent(id)}/refresh`, retry: "never", replayAfterRefresh: false, decode: value => {
        const receipt = object(value, "person_refresh");
        if (string(receipt, "status", "person_refresh") !== "queued" || string(receipt, "person_id", "person_refresh") !== id) throw new WireError("person_refresh", "a queued receipt for this person");
        return undefined;
    } }),
    // Unused by the app. Person works call personQuery() through queryCatalogItems.
    filmography: (id: string): RequestSpec<ReturnType<typeof decodeCatalogPage>> => ({ method: "GET", path: `/catalog?source=person&person_id=${encodeURIComponent(id)}&type=video&sort=-year&limit=24&image_size=small`, retry: "safe", decode: decodeCatalogPage }),
    similar: (id: string): RequestSpec<ReturnType<typeof decodeCatalogCollection>> => ({ method: "GET", path: `/recommendations/similar/${encodeURIComponent(id)}?limit=${RELATED_LIMIT}&image_size=small`, retry: "safe", decode: decodeCatalogCollection }),
    personalCapability: (): RequestSpec<boolean> => ({ method: "GET", path: "/capabilities/personal-lists", retry: "safe", decode: decodePersonalCapability }),
    membership: (kind: "watchlist" | "favorites", id: string): RequestSpec<ReturnType<typeof decodeMembership>> => ({ method: "GET", path: `/${kind}/${encodeURIComponent(id)}/membership`, retry: "safe", decode: decodeMembership }),
    // Watched is non_retryable; list PUT/DELETE are natural_idempotent but UI repeats only on press.
    // dismissHomeItem is natural_idempotent; the card menu sends it only on press.
    dismissHomeItem: (id: string, dismissal: HomeDismissal): RequestSpec<undefined> => ({
        method: "PUT",
        path: `/home/dismissals/${dismissal.surface}/${encodeURIComponent(id)}`,
        body: dismissal.surface === "continue_watching" ? { progress_updated_at: dismissal.progressUpdatedAt } : { series_id: dismissal.seriesId },
        retry: "never",
        replayAfterRefresh: false,
        decode: () => undefined,
    }),
    /** Marks or clears Not interested on a movie or series; the server refuses episodes and seasons with 422 (silo-apple `setNotInterested`). */
    setNotInterested: (id: string, marked: boolean): RequestSpec<undefined> => ({ method: marked ? "PUT" : "DELETE", path: `/not-interested/${encodeURIComponent(id)}`, retry: "never", replayAfterRefresh: false, decode: () => undefined }),
    setPersonal: (kind: PersonalAction, id: string, enabled: boolean): RequestSpec<undefined> => ({ method: enabled ? kind === "watched" ? "POST" : "PUT" : "DELETE", path: `/${kind}/${encodeURIComponent(id)}`, retry: "never", replayAfterRefresh: false, decode: () => undefined }),
};
