# Watch Party

Watch Party is an experimental synchronized playback feature gated off by default under Extra Features in Server Settings.
This client implements the opt-in, server capability gate, hub (create, join by code or invitation link, rejoin recent room), persistent room session and socket, host-pick and vote lobbies, guest readiness, suggestion ballot and host-pick strip, picker with Search and member watch state, invitation QR, Details launch, synchronized AVPlay playback with drift correction, in-player status capsule and permission controls, and the over-player room panel (issue #54).
Mixed-client live verification on a physical Samsung S95C against Apple TV or web remains open on #54 before enabling Watch Party by default.

## Reference

Source revision: silo-apple `main` at `650a0b8a4a16601a9549d54d92d7c6d2f11e64eb` for the opt-in, gate, and hub, `2a9a1b322573fe6476fd63cc7d707172ff0cc5a0` for the lobby, and `d74a30aa0a09042160e0d942b9a6b680e304b690` for synchronized playback, player controls, and room panel lifecycle (tvOS paths only).
This is not the installed Apple TV build.

| Behaviour | Apple source |
| --- | --- |
| Device opt-in, off by default | `Screens/Settings/ExperimentalFeatures.swift`, `tvOS/Screens/Settings/TVSettingsView.swift` (`EXTRA FEATURES`) |
| Entry gate | `Screens/WatchParty/WatchPartyEntry.swift` (`isAvailable`) |
| Capability check | `WatchParty/WatchPartySession.swift` (`loadCapabilities`, `supportsSynchronizedParty`, `enter`) |
| Profile menu row | `tvOS/Navigation/TVTopMenuBar.swift` (`TVProfileDropdown`) |
| Hub layout and copy | `Screens/WatchParty/WatchPartyHubView.swift` (`WatchPartyEntryView.tvLayout`), `WatchPartyComponents.swift` |
| Error text, busy state, ending a party | `WatchParty/WatchPartySession.swift` (`enter`, `endParty`), `Networking/APIv2/APIv2Client.swift` (`APIv2Error.localizedDescription`) |
| Lobby layout, copy and focus | `Screens/WatchParty/WatchPartyHubView.swift` (`WatchPartyLobbyView.tvLobby`, `WatchPartyHostControlsOverlay`, `WatchPartyEndConfirmation`, `WatchPartyRoomPanel`), `WatchPartyComponents.swift` (`WatchPartyMetrics`, `WatchPartySeatsRow`, `WatchPartyCodePill`) |
| Lobby rules | `WatchParty/WatchPartyLobbyState.swift` (`WatchPartyLobbyPolicy`), `WatchPartySession.swift` (`canStartPlayback`, `select`, `startPlayback`, `stopPlayback`, `setMode`, `setPolicy`, `mutate`) |
| Room socket and clock offset | `WatchPartySocket`, `WatchPartySession.startConnection`, `WatchPartyRoomState`, `WatchPartyClock` (`src/ui/watchPartySocket.ts`) |
| Ballot and suggestions | `WatchPartyVotes`, `WatchPartyLobbyPolicy.voteWinner`, `WatchPartyBallot` (`src/ui/watchPartyVotes.ts`, `src/ui/watchPartyBallot.ts`) |
| Invitation | `Screens/WatchParty/WatchPartyInviteView.swift`, `WatchPartyLobbyPolicy.inviteURL` |
| Picker and search | `Screens/WatchParty/WatchPartyMediaPicker.swift` (`WatchPartyMediaPicker`, `WatchPartyEpisodePicker`, `WatchPartyMediaChoiceView`, `WatchPartySearchPage`) |
| Synchronized playback & catch-up | `WatchParty/WatchPartySession.swift`, `WatchParty/WatchPartyState.swift`, `WatchParty/WatchPartyPlaybackAdapter.swift` (`src/ui/watchPartyPlayback.ts`, `src/player/watchPartySync.ts`, `src/player/watchPartyAdapter.ts`, `src/player/watchPartyCatchup.ts`) |
| In-player controls & capsule | `Screens/Player/PlayerView.swift`, `PlayerViewModel.swift`, `PlayerBufferingCapsule.swift`, `TVPlayerControls.swift`, `TVPlayerInfoHUD.swift` (`src/player/playerScreen.ts`, `src/player/hudPanes.ts`, `src/ui/watchPartyRoomPanel.ts`) |

## Opt-in

Settings › Server ends with an EXTRA FEATURES header and a Watch Party row that reads Off or On.
The choice is stored on this TV (`silo.experimental.watchParty`) and is off until chosen.
Tizen has no debug build, so Apple's debug-default-on case does not apply.
`src/session/experimentalFeatures.ts` owns it.

## Gate

The profile menu shows Watch Party, after Requests and before Settings, only when the toggle is on and `supportsSynchronizedParty` holds (`src/ui/watchPartyApi.ts`):

- `GET /watch-together/capabilities` has `state: "available"`, `allowed: true`, `socket_protocol: "silo.room.v2"` and `connection_replaced: true`.
- `GET /playback/capabilities` has `state: "available"`, `allowed: true` and the features `watch_party_coordinator_v1` and `fixed_media_file_v1`.

The check runs when Browse opens, when Settings closes and when the hub opens or Check again is chosen.
Create and join read it again first, as Apple does.
A failed read keeps the last answer and shows "Could not check Watch Party support." with the reason.

## Hub

The hub is a root page under the bar, like the Requests hub: the tab underneath stays selected, Up reaches the bar, and Back steps to the bar and then to the tab.
Layout metrics are Apple's tvOS values at 1920×1080.
Focus order is Start a party, Start a party and let everyone vote, Rejoin recent when a recent room is present, the code field, Join party and, when the server cannot host a party, Check again.
Start a party, the vote button, Rejoin recent, and Join party are disabled while the server cannot host a party and while a create or join runs; Join party is also disabled until a code is typed.
Check again is disabled while a check runs.
A disabled button takes no focus: it leaves the focus order, and the page opens on Rejoin recent (or Continue here after another device took over), else Start a party, else Check again, else the code field.
While a create, join, rejoin or check runs, the pressed button keeps focus even though it is disabled, and Up and Down pass over every disabled button.
A page drawn while one runs, such as after the room closes during End party or on reopening Watch Party, opens on Rejoin recent, else Start a party, or on Check again when the server cannot host a party, never on the code field.
Apple TV also keeps focus on Rejoin until the room opens and never focuses the code field; on the Samsung TV a focused code field would open the keyboard.
A refused request leaves focus on that button; a check that removes Check again moves focus to the opening target above.
Done on the Tizen keyboard moves focus from the code field to Join party.
A refused create or join shows the server's own text, as Apple does, including for 403 and 404.

## Lobby

Create and join open the lobby from the room the create or join answered with.
It is a full-screen page with no top bar, as on tvOS: Back steps through its pages and dismisses the lobby without leaving the room.
Layout and copy are `WatchPartyLobbyView.tvLobby` at 1920×1080: the Watch Party title with the presence dot, the code pill and Options at the top right, the hero (eyebrow, title, facts, who chose it, overview) at the left, the seats at the bottom left and the buttons with an advisory hint at the bottom right.
The backdrop uses the chosen title's backdrop or blurred poster, while `WatchPartyChoice` (`src/ui/watchPartyChoice.ts`) unconditionally omits unwatched episode stills and descriptions in the lobby and choice sheet, and `EpisodeSpoilerSettings` (`src/ui/episodeSpoilers.ts`) governs the picker's episode list (`episodesView`).

### Room state

Apple's session never polls the room: it takes the room from each host change and, after that, from the socket.
There is no manual refresh in Apple, so this client has none.
Opening a room starts a `silo.room.v2` socket (`src/ui/watchPartySocket.ts`) that outlives dismissing the lobby page (`Return to Watch Party` stays in the profile menu while engaged).
Each attempt reads the room, asks for a socket ticket and connects.
A snapshot, the host's pick and controls, readiness, who is here, playback commands, and the party ending reach every TV in the room as they happen.
An older snapshot never replaces a newer one, and an HTTP answer never replaces a snapshot that arrived after its request was sent.
A dropped socket reconnects after 1, 2, 4, 8 and then 15 seconds, and at once when it had stayed open for 30 seconds.
Pings on the open socket maintain the server clock offset (`RoomClock`), which synchronized playback uses to execute timed transport commands and anchor targets against the server clock.
Ready is a socket frame, and a frame sent while the socket is not open is dropped, as in Apple.
A vote is an HTTP call, but its card does nothing until the socket is connected and this profile's own vote has been read.
The party ends for this viewer, with the reason on the hub, when the server closes the room ("This party has ended."), when the room is gone or refuses this profile ("The party connection expired or is no longer available. Join again to continue."), or when the same profile joins from another device ("This profile joined the party on another device. Rejoin here to take over playback.").

### Host

The primary button follows `WatchPartyLobbyPolicy.primaryAction`: Choose a title (Change title once one is chosen but cannot be started), Start for everyone, Return to playback, or Return everyone to lobby when playback has reached natural end (`playbackEnded`).
A guest whose profile cannot see the playing title gets no button, as in Apple.
Change title sits beside Start for everyone, and Choose something else beside Return to playback in a host-pick room.
Under the buttons an advisory hint says who has not marked ready ("You can still start.") or "Everyone's ready.".
Focus opens on the primary button, and on the code pill when there is none.
One change runs at a time and a second is ignored while it runs, so the controls stay enabled and focus is not thrown out.
A refused change shows the server's text in the warning banner and keeps the room.
A start or live selection whose answer is lost reads the room again (`GET /rooms/{id}`), because the contract marks both non-retryable and the server may have applied them, so it is not sent twice.
A start counts as done when the room is playing (in a vote room, on the winner), and a live selection when the room holds that title at a higher selection revision, since the same title at the same revision may be the one that was already playing.

- Choose a title opens the picker (below).
  Choosing stages the title with `PUT /staged-selection` in a host-pick lobby when the server has `staged_selection`, and otherwise, or once the party is playing, sets it with `PUT /selection`.
  The chosen title shows at once from the pick and is then read from the catalog.
- Start for everyone needs a staged title and `staged_selection`, as Apple's `canStartPlayback` does.
  It calls `POST /watch-together/rooms/{id}/playback/start`; once the room enters `playing` with a file, the app-level coordinator opens the synced player automatically on all connected party members pinned to `selectedFileId`, unless a secondary Watch Party sheet holds the screen first.
- Party options (Back closes it; it opens on Close): Who chooses (needs `selection_mode_switch` and a lobby), Playback controls (Host only or Guests can play and pause), Return everyone to lobby (needs `stop_playback` and a playing party), End party for everyone and Leave party.
  Rows stay enabled while a change runs.
- End party for everyone asks "End this party for everyone?" first, then closes the room with `DELETE` and returns to the hub with "This party has ended.".
  A refused close keeps the room and shows the reason.
- Leave party closes the socket without calling HTTP delete (`DELETE /rooms/{id}`), and Back from the lobby dismisses the View while keeping the room socket live in Browse (`Return to Watch Party` reopens it).
  A host who leaves is away, and the server holds the party for them.
  End party for everyone is what closes the room.

### Vote room and suggestions

A host who chooses Start a party and let everyone vote, or Who chooses set to Everyone votes, opens a vote lobby (`src/ui/watchPartyBallot.ts`, `watchPartyVotes.ts`).
The hero asks "What are we watching?", with "Everyone votes. You start the leader." for the host and "Tap a title to vote. {host} starts the winner." for a guest.
Each suggestion is a poster card with its live vote count, an outline on the leader and a tick on the ones this profile voted for.
Select votes or takes the vote back.
In a host-pick lobby, guest suggestions appear in a side strip alongside the host's hero (`hostPickSuggestions`).
Long-pressing a suggestion card opens the ballot context menu (`suggestionMenuView`) for Start this one (`promoteSuggestion`) and Remove suggestion (`deleteSuggestion`).
The cards, the tick and the leader come from the socket's `suggestions_update`; this profile's own votes come from a read over HTTP after each connection, and a card reads "Loading your vote" until then.
A suggestion's poster is drawn only when it is on this server.
The dashed Suggest a title card, and the Suggest button, open the picker, and choosing a title there adds it to the ballot.
The leader is the most votes, a tie going to the earlier suggestion; nobody voted is no leader.
The host's primary button is Start {leader}, disabled until the ballot has been read on this connection, and Suggest a title while nobody has voted.

### Guest

A guest sees the hero, the seats, the code and Options with Leave party and Close only.
When the server takes lobby readiness (`lobby_ready`), a guest in the lobby has I'm ready, which becomes You're ready with "tap to undo", and every seat shows it.
Ready is sent over the socket and does nothing while the socket is not connected.
A guest has no HTTP leave: Leave party closes the socket and returns to the hub; Back dismisses to Browse while keeping the room open.

### Picker

Choose a title opens the picker, which reads `GET /rooms/{id}/picker` with the room token: Continue Together, On Your Watchlists, Home discovery rows, and Recently Added shelves (`Search` in the chrome opens `watchParty:search` over the catalog).
A server without the `picker` flag falls back to the viewer's own watchlist.
Focus opens on the first title once the shelves arrive.
A series the group is part-way through goes to its next episode; any other series opens its seasons as tabs over the chosen season's episodes, with the first season that is not specials selected.
A confirmation page then shows the title, loads per-member viewing history (`POST /rooms/{id}/member-state`, "Who's seen it") when `member_state` is supported, and stages it with Choose for the party or Play for everyone when already playing (or Add suggestion in a vote room).
A failed read shows the reason with Try Again, under any shelves an earlier read left.

### Invitation

The code pill and the Invite seat open the invitation: the code, "Join with this code", and Done.
When the room carries an invitation path that is a `/rooms/join` link with one token on this server (`WatchPartyLobbyPolicy.inviteURL`), a QR code for phones is drawn on the TV and "Or scan to open the invitation on a phone." shows.
Pasted invitation links in the entry code field join via `POST /watch-together/join` with `{ "join_token": ... }` when valid for the active server; invalid or foreign-server links show Apple's rejection message.

## Synchronized playback and player chrome

Synchronized playback is orchestrated by `WatchPartySyncCoordinator` (`src/ui/watchPartyPlayback.ts`), `WatchPartyPlaybackAdapter` (`src/player/watchPartyAdapter.ts`), the catch-up helpers (`WatchPartyInPlaceCatchup`, `WatchPartyHeldSeek`, `WatchPartyReloadBudget`, `WatchPartyStallTimer` in `src/player/watchPartyCatchup.ts`), and `PlaybackController` (`src/player/controller.ts`):

- **Session attach and commands:** Once playback starts for a `(contentId, fileId, selectionRevision)` context, the coordinator sends `attach_session` and keeps initial start paused/buffered in `waiting`.
  Incoming `transport_command` (`play`, `pause`, `seek`) frames drive AVPlay timed against `RoomClock` and deduplicated via `WatchPartyCommandState`, `onResyncRequired` re-sends `attach_session`, and the client reports readiness (`ready`, `500 ms` barrier retry), periodic state (`state_report`, `1.5 s` interval), and stalls (`buffering` after `2 s` grace).
- **AVPlay drift correction substitute:** Samsung AVPlay accepts only integer speeds (`±1, 2, 4, 8, 16×`) and offers no fractional micro-rate control (`CORRECTS_BY_RATE = false` in `src/player/watchPartySync.ts`).
  Gentle drift up to `IN_PLACE_SEEK_SECONDS` (`1 s` threshold, `0.4 s` `DEADBAND_SECONDS` on follow-up realign and reload landing) therefore uses `WatchPartyInPlaceCatchup` (`1 s` to `16 s` backoff, pausing nudges when the clock advances under `0.1 s` over `400 ms` per `HELD_CLOCK_INTERVAL_MS` / `HELD_CLOCK_ADVANCE_SECONDS`) and a bounded reload budget (`WatchPartyReloadBudget`, `10 s` to `60 s` backoff), alongside `2 s` host / `5 s` guest hard seek bands (`seekBand`) and `WatchPartyHeldSeek` (`1 s` match tolerance / `5 s` hold across host burst skips).
- **Source fallback:** Once per `(selectionRevision, fileId)`, when playback hits a terminal server refusal in `SOURCE_FALLBACK_REASONS` (`no_alternate_version`, `hdr_transcode_unsupported`, `subtitle_conversion_unsupported`, `transcoding_disabled`) and the server offers `watch_party_source_fallback_v1`, the coordinator calls `POST /watch-together/rooms/{id}/source-fallback` (`sourceFallback` in `src/ui/watchPartyApi.ts`) to fall back without breaking the room (`playback_failed` and `room_source_unavailable` file mismatches do not trigger fallback).
- **In-player UI and policies (`src/player/playerScreen.ts`, `src/player/hudPanes.ts`):** A top-trailing `Syncing with the party…` / `Reconnecting to the party…` capsule waits `500 ms` before showing, shifts `.player-status` down to avoid overlap, and yields immediately to `bufferingPill`.
  The Video HUD tab hides the Playback column (`speed` and `Auto-play next`) while keeping Picture options focusable.
  Play and pause controls (`canPlayPause()`, via transport buttons and remote keys) follow `selfCanControlTransport` (`host_only` vs `guest_play_pause` updated live via room snapshots), while timeline scrubbing, Skip Intro/Recap/Credits, and HUD chapter jumps (`canSeek()`) remain host-only (`selfRole === "host"`).
- **Room overlay (`src/ui/watchPartyRoomPanel.ts`) and app lifecycle (`src/ui/browse.ts`, `src/app.ts`):** Pressing Back with controls hidden (or Close/Stop, or dismissing a playback error during active room playback) opens `WatchPartyRoomPanel` in an isolated modal over live AVPlay.
  The overlay shows `Return to playback` (or `Return everyone to lobby` for hosts at natural end, refreshing an already-open panel immediately via `refresh()` on EOF) and auto-dismisses when the room leaves `playing` or advances `selectionRevision`.
  It redraws on every hub change, as do the Watch Party pages outside playback, but a control, row or region drawn the same as before stays the same element, so the focused one keeps focus without replaying its focus scale; only what changed is rebuilt.
  The create-or-join page is the exception and is drawn afresh, because its code field relists the page's controls as it is typed in.
  The Who chooses and Playback controls rows read the room when pressed, so when their value changes they update in place and keep focus.
  Secondary Watch Party sheets and app-level overlays (Change Account, Add Profile, exit dialog) defer automatic player takeover and playback resume until dismissed, and stop or `room_closed` tears playback back down to Browse.

## Details

With the switch on and the server able to host a party, More on a movie, episode or series page ends with Watch Party (or Suggest to Party when engaged as a guest or in a vote room, `src/ui/browseDetails.ts`).
A series offers the episode its hero shows.
It pushes the Watch Party page over the title, creates or updates the host-pick room selection, or adds the title as a suggestion in a vote room (`openWatchParty` in `src/ui/browse.ts`).
When the server has `staged_selection` the title is staged in the lobby.
Otherwise it is sent as a live selection, and if the room answers `playing` the synchronized player opens on its file (`WatchPartyHub.stage`).
Back from the lobby pops back to Details while keeping any active room session alive.
The title is chosen by content id alone: a version the viewer picked is not passed.

## Remaining verification and minor platform gaps

Release access stays gated off by default behind `silo.experimental.watchParty` until mixed-client live validation on a physical Samsung S95C confirms play, pause, host seek, episode switch, and a 10-second network drop staying within 1 second against Apple TV or web (tracked in #54).

- AVPlay has no fractional playback-rate nudging (`CORRECTS_BY_RATE = false`), so small drift uses in-place seeks with exponential backoff and a bounded reload budget rather than Apple's continuous rate scaling (`0.95×..1.08×`).
- Episode and movie card long-press menus (`src/ui/cardActions.ts`) do not include a Watch Party action, and launching from Details passes `content_id` without a pre-selected file version.
