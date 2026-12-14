# Samsung Simulator Evidence

Operational quirks and comparison rules for signed `.wgt` verification on the Samsung TV Web Simulator alongside Apple TV. Serialize simulator runs on a machine and confirm single ownership before installing an app or sending input so concurrent runs never mix simulator state.

## Launching the Samsung TV simulator (macOS)

1. Package a signed `.wgt` with `TIZEN_SECURITY_PROFILE="<profile>" ./scripts/build-wgt.sh` and record `shasum -a 256 dist/Sauger.wgt`.
2. Run from the simulator directory (required for NW.js relative paths) with a fresh private profile directory:
   ```sh
   simulator_dir="${TIZEN_STUDIO_HOME:-$HOME/tizen-sdk}/tools/sec-tv-simulator"
   simulator_profile="$(mktemp -d "${TMPDIR:-/tmp}/sauger-tv-simulator.XXXXXX")"
   cd "$simulator_dir"
   ./nwjs.app/Contents/MacOS/nwjs \
     --user-data-dir="$simulator_profile" \
     --remote-debugging-port=9333 \
     --disableInspector
   ```
3. Install the signed `dist/Sauger.wgt` through the simulator's app loader and launch the Sauger tile. If launch throws `Cannot read properties of null (reading 'location')`, reload the shell and launch the tile once more; treat repeated failure as a blocker.

## Simulator limits vs physical TV

- **CORS / origin blind spot:** Samsung simulator 10.0.6 runs NW.js Chromium 137 with `--disable-web-security` in `nwjs.app/Contents/Resources/app.nw/package.json`. A 200 response proves neither browser CORS headers nor physical-TV origin policy. Never infer the engine version from the TV user-agent string.
- **No working AVPlay:** Web Simulator does not play video via AVPlay; treat failed open/unavailable states there as failure-path evidence only.
- **Single-Back key code:** send TV Back key code `10009` for single-Back checks. macOS `Esc` triggers a second Back in the simulator and corrupts focus-restoration checks.

## Asset identity and Apple TV comparison

- Hash the installed JS, CSS, and changed assets *inside the running simulator* and verify they match the signed `Sauger.wgt` bytes (the `.wgt` hash alone does not prove what is running).
- Match state across before/after and Apple TV captures: identical Server, Profile, title, selection, focus, scroll position, and settings. Record each platform's source commit SHA separately from its installed build ID.
- Record exact pixel dimensions on every capture. Xcode Apple TV previews at 960×540 (for 1920×1080 logical) may sit beside Samsung at 50% only when scales are labeled explicitly; never upscale a preview and label it native.
- Keep private captures outside Git (`chmod 700` dir, `600` files). Before attaching captures to GitHub, redact server URLs, tokens, account names, DUIDs, personal media details, and on device sign-in screens (`codeScreen.ts`) both the human-readable sign-in code and the entire QR code. Close debugging clients and release simulator ownership when done.
