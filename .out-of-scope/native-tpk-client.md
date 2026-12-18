# Native `.tpk` client

Auger stays a Tizen web app (`.wgt`). We will not build a native `.tpk` version, or a native helper app, to get around the limits of the web platform.

## Why this is out of scope

Some Apple TV features need something a Samsung web app cannot reach, such as raw network sockets, a background service, or finer control of the video player. Issue #993 gathered those features and asked whether a native app should provide them.

A `.tpk` is a different app, not a setting on this one. The player, screens, focus handling and tests are all TypeScript running in the TV's web engine, so a native client would mean writing and maintaining a second app. It would still play video through Samsung's decoders, so hardware limits such as Dolby Vision would remain.

Each feature below is therefore treated as a platform limit:

- **Finding servers on the local network:** a web app has no raw UDP or mDNS sockets.
- **Approving the TV from a nearby phone:** plain JavaScript cannot listen for a phone or announce the TV. Samsung documents a WebAssembly route with the Tizen Sockets Extension, which we have not tried on a TV.
- **Smart Hub preview row:** the preview must be set from a web background service. Auger does not use one, because Tizen stops it after 5 minutes and it crashes playback on TVs without service support.
- **Styled ASS and bitmap subtitles drawn on the TV:** we have not found a renderer proven to fit a TV's memory and frame time. ASS text is shown without its styling or burned into the video by the server, and bitmap subtitles are always burned in. This one is unproven, not shown to be impossible.
- **Finer player control:** speeds between whole numbers, a Fill picture mode, buffer and dropped-frame figures, separate HDR10+ and HLG detection, and lossless audio passthrough have no usable AVPlay control.

The technical detail is in [Tizen platform constraints](../docs/tizen-platform.md).

## When to look again

Open a new issue for a single feature if Samsung adds a web API for it, or if someone shows it working in a `.wgt` on a real TV. That does not need a native app, so this decision does not block it.

## Prior requests

- #993: Blocked features and the native `.tpk` option
- #979: `.tpk` packaging
- #244: Approve the TV from a nearby phone
- #1065: Find servers on the local network
- #1066: Smart Hub preview row
- #1067: Styled ASS and bitmap subtitles
- #1073: Playback speeds between 1× and 2×
- #1074: Measured playback stats
- #1075: Fill picture mode
- #1076: HDR10+, HLG and audio passthrough
