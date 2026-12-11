import { decodeRatingSources } from "../contracts/v2/ratings.ts";
import type { RequestSpec } from "./http.ts";

export const ratingOperations = {
    /** getRatingsCapability: profile-scoped, so send it through session.call with profileScoped. */
    ratingSources: (): RequestSpec<ReadonlySet<string>> => ({ method: "GET", path: "/capabilities/ratings", retry: "safe", decode: decodeRatingSources }),
    /** The active profile's rating, 1 to 10 (stars times two). `non_retryable` and profile-scoped: callers pass `profileScoped` and `replayAfterRefresh: false`. */
    setRating: (id: string, score: number): RequestSpec<undefined> => ({ method: "PUT", path: `/ratings/${encodeURIComponent(id)}`, body: { rating: score }, retry: "never", replayAfterRefresh: false, decode: () => undefined }),
    /** Removes the active profile's rating; the server answers 204 also when there was none. Sent as `setRating` is. */
    deleteRating: (id: string): RequestSpec<undefined> => ({ method: "DELETE", path: `/ratings/${encodeURIComponent(id)}`, retry: "never", replayAfterRefresh: false, decode: () => undefined }),
};
