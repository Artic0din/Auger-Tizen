# Auger: Feature List

Auger is a third-party Samsung TV client for Silo. This list inventories what it does today and tracks compatibility and parity with Silo's Apple TV (tvOS) and Android TV apps.
Auger ships through Apps2Samsung and GitHub Releases ([Releasing](docs/releasing.md)).

Checked against the code on 3 Nov 2026 (Tizen rows reconciled against `src/` on 24 Nov 2026); update a row in the pull request that changes it.

Tizen status legend:

- ✅ implemented and covered by tests; a gap still to prove on a physical TV is named in the row
- 🟡 partial ("bones-level")
- 🚧 planned (open issue, not built)
- 🧪 experimental
- ➖ not present on this platform

Apple TV and Android TV columns: ✅ present in the app's source, 🟡 present but opt-in, experimental or limited, ➖ not found in the app's source, ? not established.
Android TV status comes from the TV column of [silo-android `FEATURES.md`](https://github.com/Silo-Server/silo-android/blob/main/FEATURES.md), its `AGENTS.md` (Current Product Exposure) and the `androidTvApp` source.
Issue numbers refer to open issues in this repository; a gap without its own issue is part of the Apple TV parity umbrella, #106.
Apple names (`TVServerSetupView` and so on) are types or paths in [silo-apple](https://github.com/Silo-Server/silo-apple).
Android names (`TvServerSetupScreen` and so on) are types or paths in [silo-android](https://github.com/Silo-Server/silo-android).
File pointers are repository-relative.

> **Validation note:** Almost every row is verified by native tests and desktop Chromium with fake Silo and AVPlay implementations, plus signed-package checks in Samsung's TV simulator.
> The composed app has run on one physical TV, an S95C on Tizen 9: device-code sign-in, profile selection, catalog reads, relaunch restore, direct play, seek, one audio-track replan, and sign-out.
> Tizen 8.0 hardware, the TV keyboard, remux/transcode and audible track changes are still open (#14, #13, #11; see [App behaviour](docs/app-behaviour.md#validation-limits)).
> Rows say "not yet validated on a TV" only where the docs call out a specific gap.

---

## Sign-in & server

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Manual server entry (HTTPS; HTTP and port under Advanced) | ✅ | ✅ | ✅ | `src/ui/signIn.ts`. A bare address tries HTTPS, then asks before using HTTP. TV keyboard not yet validated. Apple: `TVServerSetupView`. Android: `TvServerSetupScreen` |
| LAN server discovery | ➖ | ✅ | ✅ | Android: `LanServerDiscovery`. Apple: `ServerDiscovery`, used by `TVServerSetupView` |
| Device-code sign-in with QR | ✅ | ✅ | ✅ | Eight-digit code approved on Silo's web page. Proven on the S95C. Android: `TvPairDeviceScreen` |
| Password sign-in | ✅ | ✅ | ✅ | "Sign in with a password"; hidden when the server turns passwords off |
| Phone-assisted pairing (a nearby phone approves the TV) | ➖ | ✅ | ✅ | Apple: `Pairing/Receiver`, `Pairing/Companion`. Android: `TvPairingAdvertiser`, `PairingReceiver` |
| First-run onboarding tour | ➖ | ➖ | ➖ | Apple: tour compiled out on tvOS (`OnboardingTourPresentation+tvOS.swift` is a no-op). Android: phone only (`OnboardingTourScreen`) |
| Switch Server | 🟡 | ✅ | ✅ | Change account's server rail lists every saved server, with Add server under it; moving along the rail shows that server's accounts. Replaces the old manual-entry-only switch (#127). Missing: the active server first and the rest by last use (#328). Apple: `TVChangeAccountView`. Android: `TvChangeAccountScreen` |
| Change Account (several accounts per server) | 🟡 | ✅ | ✅ | `src/ui/accounts.ts`. Account cards with an initial tile, profile count and a CURRENT or SIGN IN AGAIN badge, plus Add an account; an expired account opens sign-in with its username and Back returns here. Missing: fade and chevrons when the rail or pane overflows (#326); last-used order, an opening spinner, the warning SIGN IN AGAIN badge with its lock icon, and a dimmed tile for an expired account (#328). Apple: `TVChangeAccountView`. Android: `TvChangeAccountScreen` |
| Settings › Server › Accounts (sign out of an account, add an account, remove a server) | 🟡 | ✅ | ✅ | `src/ui/accounts.ts` in management mode. Each server's accounts with profile counts, Add an account, Remove Server, Add a server, and a line on what signing out keeps. Choosing an account asks to sign out, or offers Sign in again when it has expired. This TV keeps no downloads. Missing: last-used order, and hiding a zero profile count (#328). Apple: `TVAccountsSettingsView`. Android: Accounts in `TvSettingsScreen` |
| Sign out with confirmation | ✅ | ✅ | ✅ | Cancel and Back keep the session. Android: `TvSignOutDialog` |
| Sign Out & Remove Server | ✅ | ✅ | ✅ | Signing out of a server's only account removes the server, and the confirmation says so. Remove Server in Settings › Server › Accounts signs out every account on it first. Apple: `confirmRemoveServer`. Android: `TvSignOut` |
| "Server isn't ready" screen for a server that still needs setup | ✅ | ✅ | ✅ | Server entry reads `GET /system/setup` and shows Apple TV's recovery screen. Account creation stays off the TV. Apple: `TVServerNeedsSetupView`. Android: first-run setup in `TvServerSetupViewModel` |

## Profiles

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Household profile picker (avatars, account line, Change server) | ✅ | ✅ | ✅ | `src/ui/profilePicker.ts`. Simulator-calibrated only. Android: `TvProfileSelectionScreen` |
| PIN-protected profiles, lockout handling | ✅ | ✅ | ✅ | PIN never stored; proof kept only if the viewer opts in |
| Create profile (presets, PIN, child restrictions) | ✅ | ✅ | ✅ | Ported from Apple's `CreateProfileView`. Android: `TvCreateProfileScreen`. Apple: `CreateProfileView` (tvOS layout), opened from `AddProfileTile` |
| Profile menu: Switch Profile, or Add Profile while the account has one profile | 🟡 | ✅ | ✅ | `src/ui/skyline.ts`, `src/ui/profiles.ts`. Order matches Apple: Settings, the profile row, Change Account, Sign Out. The row is Add Profile when the open account's cached list holds one profile, Switch Profile otherwise. Missing: hiding the row when the account's `max_profiles` is 1 or less. Tizen does not read `max_profiles`, so an account capped at one profile is offered Add Profile and the server refuses it after the form (#465; PR #493 waits on a capture that needs the limit set to 1, a server write). Add Profile borrows Switch Profile's icon. Apple: `ProfileMenuRow`. Android: shared `profileMenuRow` |
| Remember profile at launch | ✅ | ✅ | ✅ | Four choices in Settings > General > Profile at Launch: Automatic, Every Time, After 1 Hour, After 12 Hours (`src/session/profileLaunch.ts`, `src/ui/settings.ts`). Live server, KeyManager hardware, and emulator acceptance remain open (`docs/features/profile-launch.md`). Apple: `ProfileLaunchPreferences`. Android: Automatic, Every Time, After 1 Hour, After 12 Hours |
| Apple TV user mapping | ➖ | ✅ | ➖ | Apple-only concept (`AppleTVUserContext`) |
| Per-profile settings applied (hidden libraries, audio, quality, bitrate, seek, subtitles, title art, poster size, badges) | ✅ | ✅ | ✅ | Read from the server settings contract on each use |

## Navigation & Home

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Skyline top bar (fixed `visibleRoots` order, centred roots, anchored menus, profile avatar) | ✅ | ✅ | ✅ | `src/ui/navigation.ts`. Focus and card styling parity open (#97). Android: `TvTopMenuBar` |
| Home rows in server order, Continue Watching resume, Explore all, 20-card cap | ✅ | ✅ | ✅ | Resume goes straight to the player. First-load wait tracked in #78. Android: `TvHomeScreen` |
| Home marquee (logo, meta chips, scores, aired date, cast) | ✅ | ✅ | ✅ | Apple: `TVFocusMarquee`. Sharper backdrops open (#88). Android: `TvFocusMarquee` |
| Poster badges, watched checks, poster size (Compact/Standard/Large) | ✅ | ✅ | ✅ | Size is set in Settings › General. Android: `TvMediaCard` overlays and watched badge, Poster Size setting |
| Card actions on Select-hold (watched, favourites, watchlist) | ✅ | ✅ | ✅ | Desktop tests only; real Samsung Select repeat/release is unverified. Android: `TvMediaCardActions`. Apple: `TVMediaCard` context menu (`MediaStateMenuItems`) |
| Live home refresh (events socket) | ✅ | 🟡 | ✅ | #1068. Subscribes to `/api/v2/events/ws` (`user_state`, `catalog`) via single-use `/api/v2/events/ws-ticket` subprotocol auth (`src/contracts/v2/events.ts`, `src/api/eventsOperations.ts`, `src/ui/homeRealtime.ts`, `src/ui/browse.ts`) and quietly refreshes Home rows in place without moving focus; live-server and Samsung TV verification pending. Android: `HomeRealtimeCoordinator` (`9a443da1`). Apple: `HomeWatchStateRealtime` (`199deab1`, `user_state` only) and `docs/realtime-updates-spec.md` |
| Row headings non-focusable | ✅ | ✅ | ✅ | Tizen and Apple end a row with an Explore all tile. Apple: `MediaRow` header is plain text on tvOS. Android: `TvSectionHeader` title is plain text; only its See all link takes focus |
| Customise Home and library rows (reorder, hide, add rows and collections, Home options, reset) | ✅ | ✅ | 🟡 | #1007. Settings › General opens a rows editor for Home and each visible library: reorder, hide, show, move to top or bottom and delete a profile-built row, add rows from recipes, your collections and server collections, Home Options (Next Up Mode, New Releases First, Hide Watched Items) and Reset to Server Default, saved to `/api/v2/profile/sections` and the profile's settings ([settings.md](docs/settings.md#home-and-library-rows)). Not yet proven on a Samsung TV. Apple: `TVHomeCustomizeOverlay`, opened from `TVGeneralSettingsView`. Android: `TvHomeSectionsEditor` in Settings moves and hides rows only, stored on the device (`TvHomeSectionPreferences`) |

## Browse & libraries

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Movies and Series tabs, per-type library scope | ✅ | ✅ | ✅ | Scope remembered per server, profile and type. Android: `TvLibraryTabType`, `TvLibraryScopeStore` |
| Library modes: Recommended, Browse, Collections | ✅ | 🟡 | 🟡 | Apple: `TVLibraryTypeTabView`. Recommended shares Home's Skyline scene (#152); the historical section HTTP 422 remains unverified (#89). Android: Recommended, Browse (with A–Z rail) and Collections in `TvLibraryDetailScreen`; Genres and Recently Added not found as separate modes. Apple: three modes (`TVLibraryPill`); Genres is a filter, Recently Added a Date Added sort, A–Z the rail in Browse |
| Browse grid: sort, filters, A–Z rail, remembered choices | ✅ | ✅ | ✅ | 100 cards per read. Apple: `TVLibraryGridView`, `TVBrowseFilterUI`. Android: `TvFilterSheet`, `TvAlphabetRail` |
| Expanded section grid (60-card reads) | ✅ | ✅ | ✅ | Apple: `SectionCatalogView`. Android: `TvSectionBrowseScreen` |
| Collections (fan-card grid, personal collections) | ✅ | ✅ | ✅ | Layout parity open (#100). Android: `TvCollectionsScreen` |
| Rows of collections on Home and library pages | ✅ | ✅ | ? | `collection_posters` sections decoded into `SectionCollectionCard`s and drawn as rows on Home and library pages (#676; `docs/features/library-discovery.md`). Layout parity tracked in #100 and #765. Apple: `TVCollectionsRow`. Android TV not checked |
| Library Shuffle | ✅ | ✅ | ✅ | Server-owned; hidden in mixed-library scope. Apple: `ShuffleFeatureStore`. Android: no mixed-library screen on TV |
| Music | 🚧 | ✅ | 🟡 | Blocked on the server parity contract (#56). Android: Music tab browses the library (`TvLibraryTabType.Music`); no music player found in `androidTvApp` |
| Audiobooks | 🟡 | ✅ | ✅ | #55. Apple: `TVAudiobookDetailView`, `AudioFullPlayerView`. Android: `TvAudiobookPlayerScreen`; top-bar tab is opt-in (Settings → Show Audiobooks). Tizen has browsing, detail, full-screen AVPlay playback, multi-part timeline, chapter navigation, skip intervals, honest AVPlay speed (`1×`, `2×` on progressive streams), sleep timer, whole-book `syncProgress`, Back-to-minimize background playback with top-bar Now Playing return and Detail resume-in-place, minimized media-key controls, and clean theme/video/profile handoffs; live Samsung TV audio and hardware verification stays open |

## Search

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Text search (debounced, continuous grid, episodes when the server supports it) | ✅ | ✅ | ✅ | Uses the TV keyboard, not yet validated. Layout parity open (#99). Android: `TvSearchScreen` |
| Voice search | ➖ | ✅ | ➖ | Apple: Siri search request into `SearchView`. Android: voice is the system keyboard's mic only |

## Details & people

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Movie and series details (artwork, facts, ratings, cast and crew, versions) | ✅ | ✅ | ✅ | Layout parity open (#92). Android: `TvItemDetailScreen` |
| Series → seasons → episodes | ✅ | ✅ | ✅ | Tizen uses season chips and an inline episode rail; episode Select plays directly. Card actions retains explicit Episode information; season information remains in More |
| Series Play follows next-up or the focused episode | ✅ | ✅ | ✅ | Tizen loads the playback episode on season acceptance and missing focused episode details after a 120 ms dwell, reuses retained owners, and refreshes progress at activation. The focus-read rule exception remains pending. Apple: `TVSeriesDetailView`. Android: `TvItemDetailScreen` |
| Related titles | 🟡 | ✅ | ✅ | Series page shows "Could not load related titles" (#90). Apple: `TVSimilarRail` |
| Collections a title is in (single-collection row, or Also in) | 🚧 | ✅ | ✅ | #1006. Tizen Details has no such row and no client for `/api/v2/catalog/items/{id}/collections`. The movie box set row is separate and present (`src/ui/boxSetRow.ts`; Apple: `TVBoxSetRow`). Apple: `TVItemCollectionsRow` on `TVMovieDetailView` and `TVSeriesDetailView`. Android: `TvItemCollectionsRow` on `TvItemDetailScreen` |
| Person page (bio, age, photo, filmography preview) | ✅ | ✅ | ✅ | Layout parity open (#102). Android: `TvPersonDetailScreen` |
| Full filmography (All, Movies, Series) | ✅ | ✅ | ✅ | Server-filtered, paged. Android: filter chips on `TvPersonDetailScreen`. Apple: `TVPersonDetailContent` with `PersonFilterBar`, paged |
| Trailers | 🟡 | ✅ | ✅ | Movie and series Details show YouTube cards in Trailers & More. Select stays on the card: AVPlay cannot play them, and a Samsung YouTube handoff is unproven. Apple: `TVTrailersRail`. Android: `TvDetailTrailersSection` |
| Local extras | ✅ | ✅ | ✅ | Tizen's Trailers & More plays local extras from zero; absent embedded file IDs resolve through catalog versions, with Retry, cancellation and Back restoration. Fake-server/AVPlay tests pass; native playback and comparison remain pending. Apple: `TVTrailersRail`. Android: `TvDetailTrailersSection`, played from `TvItemDetailScreen` |
| Synopsis dialog | ➖ | ➖ | ✅ | Removed to match tvOS's non-focusable 3-line clamp (`docs/features/details-actions.md`). Android: `TvExpandableSynopsis`. Apple: `TVHeroSynopsis` |

## Personal lists & ratings

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Watchlist, Favorites, History pages | ✅ | ✅ | ✅ | Tizen and Apple: Watchlist and Favorites under For You, History in the profile menu (`src/ui/skyline.ts`). Grid parity open (#105). Android: `TvPersonalScreens` |
| Watched / favourite / watchlist actions on details | ✅ | ✅ | ✅ | Server-confirmed readback, never auto-replayed. Rating write reconcile open (#84). Android: `TvHeroToggleIconButton`. Apple: hero Watchlist button (`TVDetailActions`), Favorite/Watched in the More menu |
| Personal star rating (half stars, movies and series) | ✅ | ✅ | ✅ | Star button between Watchlist and More on movie and series Details; Left and Right change it by half a star, Select saves (`PUT /ratings/{id}`, stars × 2) or removes (`DELETE`), Back cancels. A refused write reverts with `Couldn't Update Item`; an unanswered one is held, never re-sent (`docs/features/details-actions.md#rating`). Apple: `TVRatingActionButton`, `TVRatingEditor` |
| External scores (IMDb, TMDB) | ✅ | ✅ | ✅ | TMDB logo and notice in Acknowledgements. Android: `TvDetailMetadata` and `TvFocusMarqueeModel` |
| Title art switch (this TV or all devices) | ✅ | ✅ | ✅ | Android: `TitleArtStore`, Settings → General |

## Recommendations / For You

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| For You hub (discover rows) | ✅ | ✅ | ✅ | Reuses Home renderers. Apple: `RecommendationsView`. Android: `TvRecommendationsScreen` |
| Watchlist and Favorites shortcuts from the For You menu | ✅ | ✅ | ✅ | Tizen: For You dropdown opens Watchlist and Favorites (`src/ui/skyline.ts`, `docs/features/personal-lists.md`). Android: dropdown under the For You tab in `TvTopMenuBar` |

## Calendar

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Weekly calendar, Following / Trending / All | ✅ | ✅ | ✅ | Top-bar root. Layout parity open (#101); intermittent test failure (#119). Android: `TvCalendarScreen` |

## Requests

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Requests hub, discover rows, search, detail, My Requests, cancel, remove a failed request | ✅ | ✅ | ✅ | Shown only when the server enables it. Remove Request needs `remove_failed_supported` and a failed request with nothing delivered. Bugs: focus (#74), status text (#75), artwork (#76). Layout parity open (#98). Tizen: a profile-menu item (`src/ui/skyline.ts`) that opens a root page with the top bar. Apple: in the profile menu (`TVMainTabView`). Android: `TvRequestsPage`, in the profile menu |
| Follow / unfollow a requested title | ✅ | ✅ | ✅ | Android: "Notify me when available" when the server reports `follow_supported`. Apple: "Notify Me" in `RequestDetailView`, gated on `followSupported` |
| Request administration | ➖ | ➖ | ➖ | Stays in web admin |

## Playback

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| AVPlay engine, server-planned direct play | ✅ | ✅ | ✅ | `src/player/`. Direct play proven on the S95C (Tizen 9); Tizen 8.0 open. Apple uses its own engine ([silo-apple `docs/tvos-player`](https://github.com/Silo-Server/silo-apple/tree/main/docs/tvos-player)). Android: Media3/ExoPlayer via `SiloPlaybackService` |
| Remux / HLS transcode fallback | ✅ | ✅ | ✅ | Server-planned. Progressive class not advertised. Not yet validated on a TV |
| Resume, progress every 10 s, final stop | ✅ | ✅ | ✅ | Resume reads fresh progress for up to 3 s |
| Recovery after suspend or connection loss | ✅ | ✅ | ✅ | Bounded backoff; real suspend/restore unverified (#13). Android: runtime recovery replan (`PlaybackSessionManager.replanActiveVideoSession`). Apple: `PlaybackReconnectPolicy` (bounded backoff) |
| In-player quality picker | ✅ | ✅ | ✅ | Options come from the server plan |
| Seek preview, Rewind/Fast Forward keys, profile seek intervals | ✅ | ✅ | ✅ | Player panel and scrubber parity open (#103). Android: `TvPlayerScrubber`, `TvHoldSeekIndicator` |
| Seek thumbnails | ✅ | ✅ | ✅ | Needs server trickplay. Apple: `ServerTrickplay`. Android: `TrickplayPreviews` |
| Skip intro, recap, credits | ✅ | ✅ | ✅ | Pill wording, timing, position and undo follow Apple's `IntroSkipPrompt`, `TVIntroSkipPill` and `segmentSkipLayer` (#354); Watch Intro shares Skip Intro's timer, and the pills stay enabled over the options panel and a seek preview, disabled only during a timeline scrub (#358). On-screen buttons to remove (#87). Android: `TvIntroAutoSkipBanner` |
| Autoplay next episode (10 s countdown, Cancel) | ✅ | ✅ | ✅ | Reads the server setting. Stale after the episode ends (#82) |
| Up Next panel before the episode ends (Play Next Up, Keep Watching) | ✅ | ✅ | ✅ | Shows 10, 30, 60 or 120 seconds before the end, set by Show Next Up (default 30); At end turns the early panel off and Play next follows the episode ([series autoplay](docs/playback/series-autoplay.md)). Apple: `PlayerView`, with a Show Next Up time setting. Android: `TvPlayerScreen` |
| Retry after playback fails to start | ✅ | ✅ | ✅ | A retryable first start (network, server, retryable terminal, or a route recovery that ran out of attempts) focuses Retry and replays that request at the same position. Go Back stays available. Apple: `PlayerViewModel.retry()`. Android: `TvPlayerScreen` |
| Playback error card (centred card, warning mark, "Can't play this title", icon pills) | 🟡 | ✅ | ? | #1005. Tizen still draws tvOS's earlier error page: a red mark pinned to the top, the message, and plain Retry and Go Back pills (`src/player/playerScreen.ts`, `.player-error-wall`). Apple: `TVPlayerErrorCard`, from `PlayerView.errorView(_:)`. Android TV not checked |
| Playback speed | 🟡 | ✅ | ✅ | The Video tab's Speed row offers 1× and 2× on `http_progressive` plans only (`videoOptions` in `src/player/playerHUD.ts`). Apple: HUD Speed row, 0.75× to 2.0×. AVPlay `setSpeed` takes only whole-number rates (±1, 2, 4, 8, 16×), so Apple's range cannot be matched |
| Sleep timer | ✅ | 🟡 | ✅ | Apple & Tizen: audiobook player (`AudioFullPlayerView`, `AudiobookSleepTimer`: 15/30/60 min and Off, live countdown on option pill, pauses and syncs progress at expiry); the video HUD has no way to start it |
| Chapters | ✅ | ✅ | ✅ | The player panel's Chapters tab lists the file's chapters with the current one marked, and hides when the file has none (`src/player/hudPanes.ts`, `watchChapters` in `src/api/chapterOperations.ts`). Apple: HUD Chapters tab. Android: scrubber markers |
| Info / stats HUD | 🟡 | ✅ | ✅ | The player panel has Info and Stats tabs. Stats show the playback plan (engine, protocol, codecs, resolution, configured bitrate), not measured buffer, network or frame figures ([Player HUD](docs/player-hud.md)). Apple: `TVPlayerInfoHUD`. Android: `TvPlayerHud` |
| In-player aspect mode, auto-play switch, subtitle appearance and delay | 🟡 | ✅ | ✅ | #103. The Video tab has Aspect (Fit, Stretch) and Auto-play next, and the Subtitles tab has Appearance and Delay. Fill is missing: AVPlay has no crop mode for it. Apple: `TVPlayerInfoHUD`. Android: `TvPlayerHud` |
| HDR, Dolby Vision, 4K, audio passthrough | 🟡 | ✅ | ✅ | HDR10 is claimed when `webapis.avinfo.isHdrTvSupport()` is true and the HDR setting is on. HDR10+ and HLG stay unclaimed: the probe is one boolean, and Samsung does not document those formats for every Tizen 8.0 TV. Dolby Vision is not a Playback row: Samsung exposes no Dolby Vision support check and this client claims no Dolby Vision profile. Resolution is 2160p when `webapis.productinfo.isUdPanelSupported()` returns true, and 1080p otherwise. No passthrough and no DTS (`src/player/capabilities.ts`). Android: `MediaCodecCapabilitiesProbe`, `DisplayHdrProbe`, `AudioCapabilityManager`; Dolby Vision profiles are 🟡 in silo-android |
| Watch Party | 🟡 | 🟡 | 🟡 | #54. Off by default under Extra Features; synchronized AVPlay playback, in-player capsule, permission gating, and room panel are built (`docs/features/watch-party.md`), pending mixed-client live validation on a physical Samsung S95C. Apple: opt-in under Extra Features. Android: experimental, behind Settings → Experimental → Watch Party |
| Phone "Play on TV" / remote control | ➖ | ✅ | ✅ | Apple: `TVControlReceiver`. Android: `TvSiloCastReceiver` |
| Smart Hub / Top Shelf row | ➖ | ✅ | ✅ | Apple: [`iosApp/TopShelf`](https://github.com/Silo-Server/silo-apple/tree/main/iosApp/TopShelf). Android: Watch Next row (`WatchNextRepository`) |

## Subtitles & audio

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| In-player audio track switch | ✅ | ✅ | ✅ | Server replans. On direct play the server keeps the original file and AVPlay switches the track (`client_selected_audio_track_v1`, #507). Audible change not confirmed on a TV (#11) |
| Preplay audio and file-version picker | ✅ | ✅ | ✅ | Tizen persists explicit audio picks per title or series (`PUT`/`DELETE /audio-prefs/{key}`); version picks stay visit-only. Apple: `TVPlaybackSelectorRow`. Android: `TvPlaybackSelectorRow` |
| Preplay subtitle picker (including Off) | ✅ | ✅ | ✅ | Tizen offers catalog tracks, Auto and Off, resolved against the authoritative playback inventory. Saved series preferences gate every cached episode until confirmed; sidecars without a stream index remain visit-only. Downloaded choices use the in-player menu. Native comparison remains pending. Apple: `TVPlaybackSelectorRow`. Android: `TvPlaybackSelectorRow`; Auto policy not rechecked here |
| Text subtitles (VTT/SRT, ASS dialogue) in an app overlay | ✅ | ✅ | ✅ | Captions not yet verified on a TV or simulator (#80). Android: Media3 `SubtitleManager` |
| Embedded subtitle burn-in | ✅ | ✅ | ✅ | Server burns in when transcoding is allowed. Android: server plans render, convert or burn-in. Apple: server burn-in (`needsBurnIn`) |
| ASS styling, bitmap subtitles | ➖ | ✅ | ✅ | Apple: ASS renderer ([`docs/tvos-player/ass-subtitles.md`](https://github.com/Silo-Server/silo-apple/blob/main/docs/tvos-player/ass-subtitles.md)). Android: libass in the TV player (`AndroidTvModule`) and PGS bitmap cues (`PgsSupExtractor`) |
| Profile subtitle appearance and sync offset applied | ✅ | ✅ | ✅ | Appearance has a profile/device editor in Settings; sync offset remains in the player |
| Subtitle Sync to Audio and Reset Timing | ✅ | ✅ | ? | #522. Per track, gated on `getSubtitleSyncStatus`. Progress follows by polling every 3 s for 5 min; Apple also follows realtime updates and shows a sync card over the video, which are not built. Not run against a live server. Apple: `SubtitleSyncModel`, `SubtitlesPane`. Android not checked |
| Secondary subtitles | 🟡 | ✅ | ? | #522. Only where the app draws the primary subtitle: AVPlay selects one text track, so a subtitle it draws has none. The second track's timing origin is assumed to be the primary's. Apple: `SubtitlesPane`, `AetherSubtitleOverlay`. Android not checked |
| Series subtitle choice (keep or Off) | ✅ | ✅ | ✅ | Apple: `TrackSelectionPersistence` saves per-series picks, including Off. Android: `SeriesTrackChoiceWriter` saves manual picks automatically; Tizen saves from a menu action |
| Subtitle labels by language | 🟡 | ✅ | ✅ | #77. Android: `subtitleChoiceLabel`. Apple: `TrackLabels`, used by `TVPlaybackSelectorRow` |
| AI subtitle translate / transcribe (quota-aware) | ✅ | ✅ | ✅ | Retry and duplicate-job fixes open (#83). Android: `TvAiTranslateDialog` |
| Subtitle search and download | ➖ | ✅ | ✅ | Apple: `SubtitleSearchMenu`. Android: `TvSubtitleSearchDialog` |

## Settings

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Settings categories | ✅ | ✅ | ✅ | Tizen: General, Playback, Subtitles, Diagnostics, Server (#847). Android: General, Playback, Subtitles, Diagnostics, Server (`TvSettingsCategory`) |
| Hidden libraries | ✅ | ✅ | ✅ | Apple: `HiddenLibraryPreference` applied in `TVMainTabView`; no tvOS editor. Android: `TvMainShell` leaves hidden libraries out |
| Preferred audio, quality, maximum bitrate, seek intervals | ✅ | ✅ | ✅ | Server-confirmed writes |
| Autoplay, Next Up, Skip Intros, Skip Credits switches | ✅ | ✅ | ✅ | Playback Settings has Auto-Play Next Episode, Show Next Up, Skip Intros and Skip Credits, saved to the server and drawn only when the server defines the key. Apple: `TVPlaybackSettingsView`. Android: `TvSettingsScreen` |
| Episode spoiler protection (hide unwatched stills and descriptions) | ✅ | ✅ | ✅ | Apple: `TVPlaybackSettingsView`. Android: `TvSettingsScreen` |
| Subtitle settings (language, behaviour, appearance) | 🟡 | ✅ | ✅ | Profile language/behaviour, metadata language and profile/device appearance; OS subtitle accessibility settings are unavailable |
| HDR, Dolby Vision, buffering, lossless audio, deinterlacing | 🟡 | ✅ | 🟡 | HDR is a device switch when the server offers the key. Dolby Vision is absent: Samsung exposes no Dolby Vision support check and this client claims no Dolby Vision profile. Lower quality when buffering works on playback (Apple's decision, pill and replans; default Automatically), with the Settings row and the learned-limit Reset. Seek Cache, Buffer Ahead, Lossless Multichannel Audio, TrueHD Atmos and DTS:X, Deinterlacing and its Field Rate are hidden because AVPlay has no control for them ([docs/settings.md](docs/settings.md#streaming-rows-avplay-cannot-honour)). Android has Dolby Vision, Force HDR Passthrough, buffering quality and frame-rate matching; lossless audio and deinterlacing settings not found |
| Poster size, advisory age | ✅ | ✅ | 🟡 | General Settings has Poster Size (Compact, Standard, Large) and Show Advisory Age, each drawn only when the server defines the key. Android has Poster Size; advisory age not found. Show Audiobooks is built (see Audiobooks) |
| Theme music (Play and Loop rows; Details plays the title's theme) | ✅ | ✅ | ✅ | Plays through an HTML5 `<audio>` element because AVPlay belongs to video, and stops before playback opens. Checked on an S95C (22 Nov 2026, main `2ccaadf3`, #529): an mp3 theme plays at volume 0.35, loops when asked, fades out over about 350 ms on leaving Details, resumes on return, and is paused and released (`pause()`, then `load()`) before AVPlay opens, after which AVPlay plays with its audio stream. Not proven: sound by ear (the TV stayed muted) and the other formats (flac, ogg, wav, converted AAC), since the themes checked were mp3 |
| App Language (Settings › General row and picker) | 🟡 | ✅ | ? | Tizen stores the Profile's `ui.app_language` choice across Apple's 22 languages with RTL mirroring; see [docs/translation.md](docs/translation.md) for current screen coverage and remaining Tizen-only English copy (#571). Tizen has no system per-app language. Android has the group on phone (`AppLanguageSettings.kt`); TV not checked |
| Acknowledgements (TMDB and open source) | ✅ | ✅ | ➖ | Android: Settings > Server > About shows App Version and Privacy Policy only |
| Privacy policy | ✅ | ✅ | ✅ | Settings > Server > About opens the Privacy Policy QR modal (`src/ui/settings.ts`). Android: `TvPrivacyPolicyDialog` |

## Diagnostics & support

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Diagnostics reports | ✅ | ✅ | ✅ | Tizen: 1-click **Send Diagnostics Report** (Cloudflare Worker relay → GitHub issue) plus zero-backend **Share via QR Code** backup (#847); first-party server upload is not used for third-party clients (#138). Android: `TvDiagnosticsReportScreen` |
| Notifications inbox | ➖ | ➖ | ✅ | No inbox screen found in the Apple tree. Android: `TvInboxScreen` |

## Platform & release

| Feature | Tizen | Apple TV | Android TV | Notes |
|---|:---:|:---:|:---:|---|
| Tizen 8.0+ web app (`.wgt`), AVPlay, `internet` / `tv.inputdevice` / `productinfo` privileges | ✅ | ➖ | ➖ | Apple ships a native tvOS app. Android ships a native APK (`androidTvApp`) |
| Signed builds on GitHub Releases | ✅ | ✅ | ✅ | Tizen: the Release workflow publishes signed `.wgt` builds with checksums ([Releasing](docs/releasing.md)). Apple: TestFlight. Android: Release workflow publishes Play beta and GitHub prerelease APKs |
| Samsung TV hardware beta | 🟡 | ✅ | ✅ | One S95C (Tizen 9) checked; Tizen 8.0 hardware open (#14). Android: Play beta track and sideload beta APKs |
| Apps2Samsung distribution | ✅ | ➖ | ➖ | Apps2Samsung installs from this repository and signs with the viewer's own Samsung certificate ([Releasing](docs/releasing.md)) |
| Remote keys (arrows, Enter, Back, media keys), Reduced Motion | ✅ | ✅ | 🟡 | Focus rules in [TV focus](docs/tv-focus.md). Android: D-pad and media keys handled (`TvPlayerRemoteKeyBridge`); Reduced Motion not found |

---

## Platform summary

**Tizen** is a Skyline-style 10-foot client for sign-in, profiles, Movies and Series browsing, details, search, lists, calendar, requests, opt-in audiobooks, and AVPlay playback with audio, text subtitles and AI subtitles.
It has no music browsing or Smart Hub row, and audiobook playback minimizes to the background on Back with a top-bar Now Playing shortcut until explicitly stopped or handed off to video or profile changes.
Its playback speed is limited to 1× and 2× on direct-file plans.
Watch Party is built and kept off by default under Extra Features: lobby/vote rooms, synchronized playback, in-player status capsule, permission controls, and room panel await mixed-client validation on a physical S95C (#54, [Watch Party](docs/features/watch-party.md)).

**Android TV** is a 10-foot D-pad client built on Media3/ExoPlayer, with the same top-bar layout as tvOS: Home, library-type tabs, For You and Calendar, with Requests in the profile menu.
It covers audiobooks, trailers, the subtitle suite, player extras, diagnostics, the notifications inbox and a Watch Next row.
It has no ebooks, downloads, onboarding tour, voice search, admin screens or session management, and Watch Party is experimental.

**Parity work** is tracked by the umbrella issues #106 and #107, with screen-level issues #92 to #105.
