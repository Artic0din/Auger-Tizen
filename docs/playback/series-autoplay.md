# Series autoplay

Extends manual next-episode continuation with a 10-second countdown, Cancel autoplay, pre-end Up Next prompts, and On Deck offers ([#12](https://github.com/Artic0din/Auger-Tizen/issues/12)).

The pinned server settings manifest at `cc8514943289045e7b9f7ac8d36d4968bfe93926` defines `playback.auto_play_next` as a remote boolean, introduced in revision 1, default true.
Its resolution order is `profile_device`, `profile`, `default`.
The player discovers the definition and reads its effective value through the existing profile-scoped adapter.
Its Auto-play toggles, in the player's Video pane and on the Up Next card, write this TV's value (`profile_device`), as Apple's do.
Absent, incompatible, unreadable or false preferences leave continuation manual.

The pre-end panel uses `playback.next_up_prompt_seconds`, with Apple's default of 30 seconds.
A position past the plan's duration still counts as inside that window, because AVPlay can play slightly past the duration the plan reports: while the panel is up, progress and the final stop report the duration there, and a Keep Watching dismissal (which closes the panel) holds.
With Auto-play on and a pick that counts down (a next episode or a Shuffle pick, including a panel opened from Show Up Next), the countdown reaching the plan's end (0.35 s or less left) plays the next item without waiting for the stream to complete; a panel with no countdown (Auto-play off, an On Deck offer) stays up until the stream completes (silo-apple `b4da090b`, `PlayerViewModel.updateNextUpCountdownForActivePlayback`).
The tvOS timing choices are At end (0), 10, 30, 60 and 120 seconds; the contract accepts every integer from 0 through 120.
Playback Settings exposes Show Next Up immediately after Auto-Play Next Episode in EPISODES.
Saving changes this TV's override; Use Profile Setting clears that override and restores the profile's effective timing.
The editor follows the tvOS-only source at `7baff3ef657757cc0a69202e86dd4bd5c7fcb585`, `TVPlaybackSettingsView.swift:264-288,502-508` and `TVSettingsComponents.swift:72-78`.
That source revision does not identify the installed Apple build.
Play Next Up finalizes the current session before starting its successor.
Inside the prompt window, progress and the final stop report the duration, following Apple's completion policy.
Keep Watching dismisses the panel for this prompt window and resumes playback.
The remote's Back does the same; after EOF it starts the current title's final ten seconds through a fresh authorized playback attempt.
A stream that ends short of its natural end (more than 8 seconds and 1.5% before the duration) also offers Keep Watching beside Exit Playback on the finished card, once the session has ended and was not refused; Keep Watching and Back then resume where the stream stopped (silo-apple `fc86b201`, `PlayerViewModel.nextUpOffersKeepWatching`).
Exit Playback always leaves the player, as Stop does (silo-apple `fc86b201`).
During a Shuffle the pre-end card offers the Shuffle's announced pick, read (`GET /shuffles/{id}`) when the prompt window opens, with Pick Another on its own row; no card appears while the pick has a later part to play.
Its Play Next Up ends the pick, then advances the Shuffle as the finished card does; Pick Another replaces the pick while the video plays.
On either card, Play Next Up while a Pick Another is out cancels that request and advances, so the card never offers its replacement (`PlayerViewModel.playNextShufflePick`, `cancelShuffleOperations`).
A pick whose card is up at the end advances at once with Auto-play on, and Keep Watching or Auto-play off leaves the finished card without a countdown (silo-apple `b4da090b`, `PlayerViewModel.updateNextUpPresentation`, `beginNextUpPostroll`, `playNextShufflePick`, `pickAnotherShufflePick`).
The EOF screen retains the first twelve distinct On Deck candidates in server order, excluding the current title and series.
On Deck also appears after movies, and its titles require explicit selection.

Natural AVPlay completion enters the final-stop path.
Pending progress settles and `STOP` is sent once before fresh authorized next-episode resolution; a transient `STOP` failure retries in the background so a slow server does not block episode advance, while a refusal or expired session ends continuation ([manual episode completion](playback-quality.md#manual-episode-completion)).
Autoplay is re-read after the stop handoff, with failures leaving continuation manual.
The countdown starts once a playable successor resolves and the stop handoff succeeded or moved to background retry, including across season boundaries.
When the pre-end panel was already visible, an enabled successor starts after the final stop without a second countdown.
No successor means no countdown; resolution or stop failures retain the existing retry and Back behavior.
Cancel stops the timer but preserves Play Next Up.
Manual Play Next Up and timer expiry use the same controller handoff, preventing duplicate starts.
Back, destruction, suspension and authority changes cancel continuation.
Recovery does not start a countdown: the existing transport and recovery callback barriers determine natural completion.

Native tests cover stop ordering, prompt choices, countdown timing, cancellation, disabled preference, late settings answers, authority changes and suspension.
Desktop Chromium tests cover countdown updates and D-pad cancellation.
Real Samsung AVPlay, physical remote, signed WGT and emulator validation are not established by those tests.

Apple source reference: `Silo-Server/silo-apple` commit `2c03722c3eecee64c74272258190f13e3258d959`.
`PlayerView.swift:1408-1530` defines tvOS actions, `1595-1602` the eyebrow, and `1159-1175` the On Deck row.
`TVSettingsComponents.swift:72-78` defines timing choices; `PlayerSettings.swift:790-792,1659-1660` sets the default.
`PlayerNextUpCompletionPolicy.swift:18-80` defines the completion window and reported position.
`PlayerViewModel.swift:3591-3596,3702-3729,4050-4087` covers movies, the twelve-candidate cap, and Back.
See [docs/evidence/simulator-evidence.md](../evidence/simulator-evidence.md) for signed-package and Apple TV comparison gates.
