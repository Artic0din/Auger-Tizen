import assert from "node:assert/strict";
import { test } from "node:test";
import { decodePlaybackCapabilities } from "../../src/contracts/v2/playback.ts";
import { decodeRoomAccess, type RoomAccess } from "../../src/contracts/v2/watchTogether.ts";
import { supportsWatchPartySourceFallback, watchPartyApi } from "../../src/ui/watchPartyApi.ts";
import { noticeText, WatchPartyHub, type WatchPartyApi } from "../../src/ui/watchPartyHub.ts";
import { parseWatchPartyInvitation, sameServer } from "../../src/ui/watchPartyInvite.ts";
import { fixture } from "./support/fakeSilo.ts";
import { offline, playbackCapabilities, ROOM_ID, roomAccess, roomCapabilities, unusedLobbyOperations } from "./support/watchPartyApi.ts";

test("sameServer matches scheme, host, default port and path, ignoring trailing slashes", () => {
    assert.equal(sameServer("https://silo.example.test", "https://silo.example.test/"), true);
    assert.equal(sameServer("https://silo.example.test:443/media/", "https://silo.example.test/media"), true);
    assert.equal(sameServer("http://tv.local:80/silo", "http://tv.local/silo"), true);
    assert.equal(sameServer("https://silo.example.test:8443", "https://silo.example.test"), false);
    assert.equal(sameServer("http://silo.example.test", "https://silo.example.test"), false);
    assert.equal(sameServer("https://silo.example.test/a", "https://silo.example.test/b"), false);
    assert.equal(sameServer("not a url", "https://silo.example.test"), false);
});

test("parseWatchPartyInvitation accepts web, sauger://, and silo:// links and rejects malformed ones", () => {
    assert.deepEqual(
        parseWatchPartyInvitation("https://silo.example.test/rooms/join?token=abc-123"),
        { serverUrl: "https://silo.example.test", joinToken: "abc-123" },
    );
    assert.deepEqual(
        parseWatchPartyInvitation("http://tv.local:8096/media/rooms/join?token=tok%201&extra=yes"),
        { serverUrl: "http://tv.local:8096/media", joinToken: "tok 1" },
    );
    assert.deepEqual(
        parseWatchPartyInvitation("sauger://watch-party?server=https%3A%2F%2Fsilo.example.test%2Fmedia%2F&token=app-tok"),
        { serverUrl: "https://silo.example.test/media", joinToken: "app-tok" },
    );
    assert.deepEqual(
        parseWatchPartyInvitation("SILO://WATCH-PARTY/?server=HTTP://tv.local:8080&token=silo-tok"),
        { serverUrl: "http://tv.local:8080", joinToken: "silo-tok" },
    );

    const invalid = [
        "",
        "   ",
        "K7M2QX",
        "https://silo.example.test/rooms/other?token=abc",
        "https://silo.example.test/rooms/join",
        "https://silo.example.test/rooms/join?token=",
        "https://silo.example.test/rooms/join?token=a&token=b",
        "https://user:pass@silo.example.test/rooms/join?token=abc",
        "https://silo.example.test/rooms/join?token=abc#frag",
        "https://silo.example.test/rooms/join?token=abc#",
        "sauger://not-party?server=https://silo.example.test&token=abc",
        "sauger://watch-party/extra?server=https://silo.example.test&token=abc",
        "sauger://watch-party:1234?server=https://silo.example.test&token=abc",
        "sauger://watch-party?server=https://silo.example.test&token=abc#frag",
        "sauger://watch-party?server=https://silo.example.test&server=https://other&token=abc",
        "sauger://watch-party?server=ftp://silo.example.test&token=abc",
        "sauger://watch-party?server=https://user@silo.example.test&token=abc",
        "sauger://watch-party?server=https://silo.example.test?q=1&token=abc",
        "sauger://watch-party?server=https://silo.example.test&token=",
        `https://silo.example.test/rooms/join?token=${"x".repeat(4097)}`,
        "ftp://silo.example.test/rooms/join?token=abc",
    ];
    for (const value of invalid) {
        assert.equal(parseWatchPartyInvitation(value), undefined, value);
    }
});

test("supportsWatchPartySourceFallback and watchPartyApi expose serverUrl, joinByToken and sourceFallback", async () => {
    const base = playbackCapabilities();
    assert.equal(supportsWatchPartySourceFallback(base), false);
    assert.equal(supportsWatchPartySourceFallback(decodePlaybackCapabilities({ ...fixture("playback_capability_available"), features: ["watch_party_source_fallback_v1"] })), true);
    assert.equal(supportsWatchPartySourceFallback(decodePlaybackCapabilities({ ...fixture("playback_capability_available"), allowed: false, features: ["watch_party_source_fallback_v1"] })), false);

    const calls: { path: string; body: unknown; roomToken: string | undefined; profileScoped: boolean | undefined }[] = [];
    const expected: RoomAccess = roomAccess({ selected_file_id: "42", selection_revision: 2 });
    const api = watchPartyApi({
        http: { base: { baseUrl: "https://silo.example.test/media/", apiRoot: "https://silo.example.test/media/api/v2" } } as never,
        call: async spec => {
            calls.push({ path: spec.path, body: spec.body, roomToken: spec.roomToken, profileScoped: spec.profileScoped });
            return expected as never;
        },
    });
    assert.equal(api.serverUrl, "https://silo.example.test/media/");
    const joined = await api.joinByToken?.("tk-invite", new AbortController().signal);
    assert.equal(joined?.room.selectedFileId, "42");
    const fallback = await api.sourceFallback?.(ROOM_ID, "room-proof", { selectionRevision: 2, failedFileId: "41", reason: "no_alternate_version" }, new AbortController().signal);
    assert.equal(fallback?.room.selectionRevision, 2);
    assert.deepEqual(calls, [
        { path: "/watch-together/join", body: { join_token: "tk-invite" }, roomToken: undefined, profileScoped: true },
        { path: `/watch-together/rooms/${ROOM_ID}/source-fallback`, body: { selection_revision: 2, failed_file_id: "41", reason: "no_alternate_version" }, roomToken: "room-proof", profileScoped: true },
    ]);
});

test("WatchPartyHub joins web and app links, blocks wrong-server links and already-in-party calls, and tracks source fallback capability", async () => {
    const tokens: string[] = [];
    let hasFallbackFeature = false;
    const api: WatchPartyApi = {
        ...unusedLobbyOperations,
        serverUrl: "https://silo.example.test/media",
        capabilities: async () => roomCapabilities(),
        playbackCapabilities: async () => hasFallbackFeature
            ? playbackCapabilities({ features: ["watch_party_coordinator_v1", "fixed_media_file_v1", "watch_party_source_fallback_v1"] })
            : playbackCapabilities(),
        createRoom: async () => roomAccess(),
        joinByCode: async code => roomAccess({ code }),
        joinByToken: async token => { tokens.push(token); return roomAccess({ self_can_manage_room: false, self_role: "guest" }); },
        closeRoom: async () => undefined,
    };

    const hub = new WatchPartyHub(api, () => undefined, { ...offline(), supported: true });
    assert.equal(hub.supportsSourceFallback, false);

    // Wrong server rejects immediately without capability probes or joinByToken calls.
    await hub.join("https://other.example.test/media/rooms/join?token=abc");
    assert.equal(noticeText(hub.state.error ?? ""), "This invitation is for another server. Select that server and open the invitation again.");
    assert.deepEqual(tokens, []);

    // Web link for matching server (with default port & trailing slash) joins via token.
    await hub.join("https://silo.example.test:443/media/rooms/join?token=web-tk");
    assert.deepEqual(tokens, ["web-tk"]);
    assert.equal(hub.state.room?.roomId, ROOM_ID);

    // Entering while already in a room fails cleanly with alreadyInParty.
    await hub.create("host_pick");
    assert.equal(noticeText(hub.state.error ?? ""), "You're already in a party. Leave it to join a different one.");

    hub.leave();
    hasFallbackFeature = true;
    await hub.join("sauger://watch-party?server=https%3A%2F%2Fsilo.example.test%2Fmedia%2F&token=app-tk");
    assert.deepEqual(tokens, ["web-tk", "app-tk"]);
    assert.equal(hub.supportsSourceFallback, true);

    hub.leave();
    await hub.join("silo://watch-party?server=https%3A%2F%2Fsilo.example.test%2Fmedia&token=silo-tk");
    assert.deepEqual(tokens, ["web-tk", "app-tk", "silo-tk"]);

    hub.leave();
    await hub.join("https://silo.example.test/media/rooms/other?token=bad");
    assert.equal(noticeText(hub.state.error ?? ""), "This Watch Party invitation is invalid.");

    const { serverUrl: _omitted, ...apiWithoutServer } = api;
    const noServerHub = new WatchPartyHub(apiWithoutServer, () => undefined, { ...offline(), supported: true });
    await noServerHub.join("https://silo.example.test/media/rooms/join?token=web-tk");
    assert.equal(noticeText(noServerHub.state.error ?? ""), "This invitation is for another server. Select that server and open the invitation again.");
    assert.deepEqual(tokens, ["web-tk", "app-tk", "silo-tk"]);
});
