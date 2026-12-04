# Samsung Simulator Evidence

Operational quirks and comparison rules for signed `.wgt` verification on the Samsung TV Web Simulator alongside Apple TV.

## Launching the Samsung TV simulator (macOS)

1. Package a signed `.wgt` with `TIZEN_SECURITY_PROFILE="<profile>" ./scripts/build-wgt.sh`.
2. `cd "$TIZEN_STUDIO_HOME/tools/sec-tv-simulator"` before launching (required for NW.js relative paths):
   ```sh
   ./nwjs.app/Contents/MacOS/nwjs \
     --user-data-dir="$TMP_SIM_PROFILE" \
     --remote-debugging-port=9333 \
     --disableInspector
   ```
3. If launch throws `Cannot read properties of null (reading 'location')`, reload the shell and relaunch once; treat repeated failure as a blocker.

## Simulator limits vs physical TV

- **CORS / origin blind spot:** Samsung simulator 10.0.6 runs NW.js Chromium 137 with `--disable-web-security` in `nwjs.app/Contents/Resources/app.nw/package.json`. A 200 response proves neither browser CORS headers nor physical-TV origin policy. Never infer the engine version from the TV user-agent string.
- **No working AVPlay:** Web Simulator does not play video via AVPlay; treat failed open/unavailable states there as failure-path evidence only.
- **Single-Back key code:** send TV Back key code `10009` for single-Back checks. macOS `Esc` triggers a second Back in the simulator and corrupts focus-restoration checks.

## Asset identity and Apple TV comparison

- Hash the installed JS, CSS, and changed assets *inside the running simulator* and verify they match the signed `Auger.wgt` bytes (the `.wgt` hash alone does not prove what is running).
- Record exact pixel dimensions on every capture. Xcode Apple TV previews at 960×540 (for 1920×1080 logical) may sit beside Samsung at 50% only when scales are labeled explicitly; never upscale a preview and label it native.
- Keep private captures outside Git (`chmod 700` dir, `600` files), redact server URLs/tokens/personal media before attaching to GitHub, and release simulator/device ownership when done.
