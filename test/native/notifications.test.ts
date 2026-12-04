import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationOperations as api } from "../../src/api/notificationOperations.ts";
import { decodeNotificationCapability, decodeNotificationPage, decodeUnreadCount } from "../../src/contracts/v2/notifications.ts";
import { WireError } from "../../src/contracts/v2/wire.ts";

const row = {
    id: "01JE60NVY00000000000000000", type: "episode.available", profile_id: "p-owner",
    series_title: "Harbor Lights", episode_title: "Pilot", series_id: "series:s1", episode_id: "episode:s1e11",
    library_id: "13", season_number: 0, episode_number: 1, poster_path: "poster", poster_url: "/artwork",
    poster_thumbhash: "hash", reason_flags: { future: { nested: [true, null] } },
    created_at: "2026-12-01T12:00:00Z", read_at: null,
};
const through = "snapshot+/= opaque";
const cursor = "next?+/=&";
const payload = { items: [row], read_cutoff: through, page: { has_more: true, next_cursor: cursor } };

test("notification decoders preserve opaque snapshot and continuation tokens, optional fields and future events", () => {
    const page = decodeNotificationPage(payload);
    assert.equal(page.nextCursor, cursor);
    assert.equal(decodeNotificationPage({ items: [], read_cutoff: through, page: { has_more: false } }).nextCursor, undefined);
    assert.equal(page.readCutoff, through);
    assert.deepEqual(page.items[0], {
        id: row.id, type: row.type, profileId: row.profile_id, seriesTitle: row.series_title, episodeTitle: row.episode_title,
        seriesId: row.series_id, episodeId: row.episode_id, libraryId: "13", seasonNumber: 0, episodeNumber: 1,
        posterPath: "poster", posterUrl: "/artwork", posterThumbhash: "hash", reasonFlags: row.reason_flags,
        createdAt: Date.parse(row.created_at), readAt: undefined,
    });
    const next = decodeNotificationPage({ items: [{ id: row.id, profile_id: "other", type: "future.type", created_at: row.created_at, read_at: row.created_at }], read_cutoff: through, page: { has_more: false } });
    assert.equal(next.items[0]?.type, "future.type");
    assert.equal(next.items[0]?.readAt, Date.parse(row.created_at));
    assert.equal(next.nextCursor, undefined);
    assert.equal(decodeNotificationCapability({ in_app: { enabled: true }, future: [] }), true);
    assert.equal(decodeNotificationCapability({ in_app: { enabled: false } }), false);
    assert.equal(decodeUnreadCount({ count: 0 }), 0);
});

test("notification contract rejects malformed fields before presenting them", () => {
    for (const bad of [{}, { in_app: [] }, { in_app: { enabled: 1 } }]) assert.throws(() => decodeNotificationCapability(bad), WireError);
    for (const count of [-1, 1.5, "1", null]) assert.throws(() => decodeUnreadCount({ count }), WireError);
    for (const fields of [{ id: "" }, { type: null }, { profile_id: "" }, { created_at: "yesterday" }, { read_at: false },
        { reason_flags: [] }, { reason_flags: null }, { season_number: 1.5 }, { poster_url: {} }]) {
        assert.throws(() => decodeNotificationPage({ ...payload, items: [{ ...row, ...fields }] }), WireError);
    }
    for (const fields of [{ items: {} }, { read_cutoff: "" }, { read_cutoff: 1 }, { read_cutoff: undefined }, { page: undefined }, { page: { has_more: true } }, { page: { has_more: 1 } }]) {
        assert.throws(() => decodeNotificationPage({ ...payload, ...fields }), WireError);
    }
    assert.throws(() => decodeNotificationPage({ items: [], page: { has_more: false } }), WireError);
});

test("inbox operations bind decoders, encode cursors and send each 204 write once", () => {
    for (const [operation, path] of [[api.capabilities(), "/notifications/capabilities"], [api.unreadCount(), "/notifications/unread-count"]] as const) {
        assert.equal(operation.path, path);
        assert.equal(operation.method, "GET");
        assert.equal(operation.retry, "safe");
    }
    assert.equal(api.capabilities().decode({ in_app: { enabled: true } }), true);
    assert.equal(api.unreadCount().decode({ count: 4 }), 4);
    const first = new URL(api.list().path, "https://example.test");
    assert.equal(first.pathname, "/notifications");
    assert.deepEqual(Object.fromEntries(first.searchParams), { limit: "24", status: "all" });
    const more = api.list(cursor, 7);
    assert.equal(more.method, "GET");
    assert.equal(more.retry, "safe");
    assert.deepEqual(Object.fromEntries(new URL(more.path, first).searchParams), { limit: "7", status: "all", cursor });
    assert.equal(more.decode(payload).readCutoff, through);
    for (const [write, path, body] of [[api.markRead("a/b"), "/notifications/a%2Fb/read", {}], [api.markAllRead(through), "/notifications/read-all", { through }]] as const) {
        assert.equal(write.method, "POST");
        assert.equal(write.path, path);
        assert.deepEqual(write.body, body);
        assert.equal(write.retry, "never");
        assert.equal(write.decode(undefined), undefined);
    }
});
