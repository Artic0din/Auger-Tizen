import { boolean, instant, integer, nonEmptyString, object, optionalInstant, string, WireError } from "./wire.ts";

export interface NotificationItem {
    readonly id: string;
    readonly type: string;
    readonly profileId: string;
    readonly libraryId: string | undefined;
    readonly seriesId: string | undefined;
    readonly episodeId: string | undefined;
    readonly seriesTitle: string | undefined;
    readonly episodeTitle: string | undefined;
    readonly seasonNumber: number | undefined;
    readonly episodeNumber: number | undefined;
    readonly posterPath: string | undefined;
    readonly posterUrl: string | undefined;
    readonly posterThumbhash: string | undefined;
    readonly reasonFlags: Readonly<Record<string, unknown>> | undefined;
    readonly createdAt: number;
    readAt: number | undefined;
}

export interface NotificationPage {
    readonly items: NotificationItem[];
    readonly nextCursor: string | undefined;
    readonly readCutoff: string | undefined;
}

export function decodeNotificationCapability(value: unknown): boolean {
    const channels = object(value, "notifications.capabilities");
    return boolean(object(channels.in_app, "in_app"), "enabled", "in_app");
}

export function decodeUnreadCount(value: unknown): number {
    const count = integer(object(value, "unread"), "count", "unread");
    if (!Number.isSafeInteger(count) || count < 0) throw new WireError("unread.count", "a nonnegative integer");
    return count;
}

function decodeItem(value: unknown): NotificationItem {
    const path = "notifications.items[]";
    const item = object(value, path);
    const text = (key: string) => item[key] == null ? undefined : string(item, key, path);
    const number = (key: string) => item[key] == null ? undefined : integer(item, key, path);
    return {
        id: nonEmptyString(item, "id", path), type: nonEmptyString(item, "type", path),
        profileId: nonEmptyString(item, "profile_id", path),
        libraryId: text("library_id"), seriesId: text("series_id"), episodeId: text("episode_id"),
        seriesTitle: text("series_title"), episodeTitle: text("episode_title"),
        seasonNumber: number("season_number"), episodeNumber: number("episode_number"),
        posterPath: text("poster_path"), posterUrl: text("poster_url"), posterThumbhash: text("poster_thumbhash"),
        reasonFlags: item.reason_flags === undefined ? undefined : object(item.reason_flags, path + ".reason_flags"),
        createdAt: instant(item, "created_at", path), readAt: optionalInstant(item, "read_at", path),
    };
}

export function decodeNotificationPage(value: unknown): NotificationPage {
    const path = "notifications";
    const page = object(value, path);
    if (!Array.isArray(page.items)) throw new WireError(path + ".items", "an array");
    const items = page.items.map(decodeItem);
    const readCutoff = nonEmptyString(page, "read_cutoff", path);
    const paging = object(page.page, path + ".page");
    const nextCursor = boolean(paging, "has_more", path + ".page") ? nonEmptyString(paging, "next_cursor", path + ".page") : undefined;
    return { items, readCutoff, nextCursor };
}
