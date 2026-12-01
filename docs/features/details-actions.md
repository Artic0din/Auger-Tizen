# Details actions

Canonical specification for movie, series, season, and episode Details hero entry, action row, popovers, inline episode rail, and directional scrolling (`src/ui/browseDetails.ts`, `src/ui/detailsState.ts`, `src/ui/detailsActions.ts`).
For preplay audio/subtitle persistence and fresh resume resolution, see [Skyline browse shell: Preplay audio, subtitles and resume](skyline-browse-shell.md#preplay-audio-subtitles-and-resume).

## Entry loading

- Series entry focuses Watchlist (`TVDetailActions.entryAction`) while the initial episode list loads or Play has no resolved episode label (including cached-detail first paint and empty episode responses before playback detail lands). Once Play gets a title, it claims focus once unless the viewer moved or pressed Select (which keeps Watchlist focused); later repaints do not move focus unless the focused item disappears.
- Explicit navigation to a season or action during loading preserves the viewer's focus. Failures and empty lists keep ordinary recovery targets reachable.
- Each Details route presentation carries a distinct `View.visitKey`, so pushing a fresh Details route opens on its primary action at scroll zero without clearing an ancestor's snapshot, while returning from an episode page retains the selected season.

## Actions and popovers

- **Action row:** Play/Resume, Start Over (when available, 76×76 circle with `backward.end.fill`, label shown on focus), Version, Audio, Subtitles, Watchlist, Rating (movies and series only; see [Rating](#rating)), and More. Unfocused Play shares the circles' 10% white fill.
- **Popover surface (`TVActionPopoverMenu`):** Version, Audio, Subtitles, and More share one 560 px popover (black 45% translucent substitute for Liquid Glass, 1 px white 10% inner lip, 22 px radius, monospaced 14 px header, 54 px title-only rows in More, 76 px two-line rows in pickers, scaling from 0.96 over 180 ms). Lists over 7 rows scroll inside 504 px centered on the initial selection. Selection, Back, Left, and Right dismiss the popover and restore its trigger.
- **Audio and subtitle rows:** Audio leads with language and moves track title before codec/layout/Default/Preferred on the detail line. Embedded subtitles without a codec read `Unsupported format` and sidecars without a stream index read `Available in player` (both dimmed at 40% and unfocusable).
- **More menu order:**
  - Movies: Favorites, Mark as Watched/Unwatched, Find Trailers, Translate Description (capability/language gated), Not Interested (`user_state.not_interested` gated), Watch Party (experimental opt-in + server capability).
  - Series: Shuffle Series / Shuffle Season (when capability supports the scope and at least two playable episodes exist), Show Series Info (only when an episode owns the hero), Favorites, Mark Series Watched/Unwatched, Mark Season Watched/Unwatched (hidden if season watch state is absent), Find Trailers, Translate Description, Not Interested, Watch Party.
- **Find Trailers:** profile-scoped non-retryable `POST /api/v2/catalog/items/{id}/trailers/refresh` (never replayed after token refresh), polling item detail every 3 s (at least 60 s before five unchanged polls settle, 120 s max). New local extras publish immediately; new remote-only YouTube results while remote cards are hidden resolve with `detail.trailerFetch.unplayable` (`TrailerFetchCoordinator.outcome`). Leaving pauses observation; returning resumes without another POST; Authority changes discard it.
- **Not Interested:** writes `PUT`/`DELETE /not-interested/{id}` (idempotent), updates state optimistically, removes the title from Home recommendation rows and every For You row via `notInterestedStore.ts`, and rolls back with `Couldn't Update Item` on failure.
- **Failure alerts (`MediaActionFeedback`):** definite write refusals show `Couldn't Update Item` (`Couldn't Update Watched Status` for seasons; `Couldn't Shuffle` for shuffle with Apple's 409/404/default copy). Unanswered network/timeout writes hold the change (`Change Not Confirmed` with `Discard Held Change`) and reconcile by reading state rather than auto-replaying.
- **Removed controls (tvOS parity):** Read synopsis (synopsis is a non-focusable 3-line clamp at 92% white) and the Season details button (season tabs drive the inline rail).

## Rating

The active profile's own rating of a movie or series, in half stars (`TVRatingActionButton`, `TVRatingEditor`, `ItemDetailViewModel.setRating`; `src/ui/ratingEditor.ts`, `src/ui/detailsState.ts`, `src/ui/detailsActions.ts`).
Season and episode pages have none; a series page rates the series, also while an episode owns the hero.

- **Button:** a 76 px circle between Watchlist and More, with an outline star when unrated and an accent-filled star when rated; focus reveals `Rate` or `Rate Series` like the other circles. A watched, unrated title gets a 2 px accent ring while unfocused.
- **Editing:** Select widens the same focus target into a white pill: `SERIES` on a series page, a back chevron (dim at no stars), five 48 px stars with half fills, a forward chevron (dim at five), and the value (`–` at none). The draft starts at the rating, or three stars when unrated.
- **Keys while editing:** the button owns the remote. Left and Right change the draft by half a star (mirrored in Arabic, where five stars lie to the left), Select saves, Back cancels without leaving the page, and Up, Down and Play/Pause do nothing, so no other control takes focus. Focus leaving the button cancels.
- **Hint:** one line 12 px under the action row, positioned so nothing on the page moves: the editing hint, `No rating · Select to remove it` at no stars, then `Saved` (`Saved for the whole series`) or `Rating removed` for 3 s. Hold to remove is off on tvOS (`supportsHold = false`) and is not built.
- **Writes:** saving sends `PUT /ratings/{id}` with `{"rating": stars × 2}` (3.5 stars is 7); no stars over a saved rating sends `DELETE`; an unchanged draft sends nothing. Both are `non_retryable`, profile-scoped and never replayed after a refresh. The new value shows at once; one write is in flight per page, and only the newest value chosen meanwhile is sent after it, unless it equals what the server just accepted. A page that takes over its title's earlier page (`restore`) while a write is still out shows the value being written, and a value picked on it joins the earlier page's queue, so the title keeps one queue and the last pick is saved last, as `ItemDetailViewModel`'s per-title `ratingWrites` does; if that write is refused, held or dropped, the new page reports it as its own and drops the value chosen meanwhile.
- **Failure:** a refused write puts the last confirmed rating back with `Couldn't Update Item`. An unanswered one also reverts and is held (`Change Not Confirmed`): a later save shows the alert instead of sending, until `Discard Held Change` reads the title again. A Details read sent before a rating change cannot put the older rating back, and a profile change drops an unanswered write without applying its answer.
- **Hero:** `You ★ 3.5` (`Your series rating ★ 3.5` on a series) follows the external scores and comes before the genres; the external scores drop first when the line is full.

## Series seasons and episode rail

- **Initial season and episode selection:** follows Apple's rollup order: requested/cached season, in-progress season, partially watched season, first unplayed numbered season, Specials, then first numbered season; within a season, in-progress (`user_data.is_in_progress`), first unwatched, then first episode.
- **Season pills and episode dwell:** borderless capsules (100 px horizontal inset, 24 px padding, 12 px gap, 20% selected / 5% unselected fill). Resting 70 ms on a missing season pill reads that season once; resting 120 ms on an uncached episode card reads missing full catalog detail (max 4 concurrent reads, 16 retained playback owners per route; see [tv-focus.md](../tv-focus.md#never-fetch-on-focus)).
- **Windowing and captions:** joins contiguous loaded seasons, warms at least 8 episodes per side on initial load/season change, and clamps terminal scroll at Compact/Standard/Large poster sizes without extra clearance. Anchored episode captions use 20 pt semibold single-line tail truncation.
- **Failures:** selected-season failures stay on their season and retry only via explicit Retry (never automatically on reconnect); failed edge neighbors show `Couldn't load more episodes. Move away and back to retry.`

## Scroll and layout parity

- **Supporting sections order:** Cast & Crew (unclipped right scroll inset), Trailers & More (local extras play from zero; remote YouTube cards are hidden until a Samsung YouTube handoff is proven), Related Movies / Recommended Series, then Details facts table (one focusable block, 140 px page bottom padding). A movie adds its box set and then its collections after Trailers & More; a series adds its collections after Cast & Crew. Each of those rows shows only while the newest search capabilities, Search's included, advertise it (`box_sets`, `item_collections`); a failed capability read keeps a row already shown. Down at the final section holds focus.
- **Collections row** ([`TVItemCollectionsRow.swift`](https://github.com/Silo-Server/silo-apple/blob/b4da090b80b92ed06a2b740404a21bd28b6b8622/iosApp/iosApp/tvOS/Screens/Detail/TVItemCollectionsRow.swift)): read with `listCatalogItemCollections` each time the page loads or is returned to when search capabilities advertise `item_collections`. When one collection holds the title and the server sends titles, the row is headed with its name and shows up to six of them, ending with Explore all; otherwise an Also in row shows a collection card for each. Cards use the box set row's 220 px posters 44 px apart. Collection cards and Explore all open the collection; title cards open Details. Entering the row lands on the card last left while it is still shown, else the first. A 404, a failed first read, or no collections leaves no row; a failed reread keeps it.
- **Directional reveal (`SkylineScroll`):** hero actions, season pills, and episode rail stay at scroll zero (`450 ms` ease-in-out on movies, `550 ms` cubic-bezier on series); Down centers the target supporting section (scaling Related headings with Poster Size: Compact 547/321, Standard 500.8/297.9, Large 434.8/264.9); Up resets to zero when the heading and focused artwork fit there.
- **Metadata:** outlined content-rating chip, inline external rating artwork, and optional advisory-age chip (`advisoryAgeBadgeLabel` when Show Advisory Age is on).

## Accepted differences

1. **Movie hero height:** Apple fixes Movie hero height at 690 px and clips long text (which can clip focused Play). Tizen uses `min-height: 690px` and expands so focused Play stays visible per [tv-focus.md](../tv-focus.md).
2. **Series readout without values:** Tizen hides empty Version/Audio/Subtitles readout bars once loading finishes with no known values (preserving vertical space), because playback detail loads lazily for the focused/next-up episode.
3. **Scroll back to hero:** Tizen animates scroll directly without tvOS's focus-engine scroll-lock polling.
4. **Update Required alert:** omitted because Tizen has no server update-requirement classification.
5. **Visual substitutes:** translucent black fill substitutes for Liquid Glass, and bundled `Inter` substitutes for SF Pro.

## References

- Apple TV (`silo-apple`, tvOS paths under `iosApp/iosApp/`): `7baff3ef`, `b3d08d44`, `df891d2e`, `5780c84`, `7e478b2`, `08ff656f`, `29c0dd43` (`TVDetailHero.swift`, `TVMovieDetailView.swift`, `TVSeriesDetailView.swift`, `TVDetailActions.swift`, `TVActionPopoverMenu.swift`, `TVEpisodeRail.swift`, `TVDetailFocusScroll.swift`, `TVTrailersRail.swift`), and `c4cbdeb4` for the rating (`TVRatingActionButton.swift`, `TVRatingEditor.swift`, `Components/Ratings/RatingScore.swift`, `Screens/Detail/ItemDetailViewModel.swift`).
- Verification: desktop Chromium tests cover synthetic behavior only; follow [docs/evidence/simulator-evidence.md](../evidence/simulator-evidence.md) for signed `.wgt` verification and same-state Apple TV comparisons.
