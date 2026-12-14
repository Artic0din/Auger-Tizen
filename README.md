# Sauger

[sauger.dev](https://sauger.dev)

Sauger is a modified version of [Auger](https://github.com/Artic0din/Auger-Tizen) by Artic0din and contributors; see [NOTICE.md](NOTICE.md).

<p align="center">
  <img src="./assets/readme/hero.svg" width="100%" alt="Sauger, a Silo client for Samsung TV. An independent project, not affiliated with Silo Media L.L.C." />
</p>

Sauger is a third-party Samsung TV client for [Silo](https://siloserver.org), the self-hosted media server.
It is not made by, endorsed by, or affiliated with Silo Media L.L.C.

It is a Tizen web app (`.wgt`) for Samsung TVs running Tizen 5.0 or later.
Support for versions older than 8.0 is new and still needs testing on real TVs.
The installed OS version, not the TV's model year, decides compatibility.
[FEATURES.md](FEATURES.md) lists what it does today and tracks parity with Silo's Apple TV app.

## How it works

<p align="center">
  <img src="./assets/readme/how-it-works.svg" width="100%" alt="Sauger on a Samsung TV signs in to your Silo server, browses it over /api/v2, and plays the stream the server plans through Samsung's AVPlay." />
</p>

1. **Sign in.** Approve a device code from another device, or use a password, then pick a profile and enter its PIN if it has one.
2. **Browse.** Sauger reads your libraries through Silo's native `/api/v2`, and nothing else.
3. **Play.** The server plans Direct Play, Remux or an HLS Transcode from what the TV can decode, and Samsung's AVPlay plays it.

## Install

Download `Sauger.wgt` from [GitHub Releases](https://github.com/LiamKenyon/Sauger-Tizen/releases) once the first release is published, or build it from source.
Sauger is not yet listed in the Apps2Samsung catalog.

Sauger installs as a new app, separate from Auger, so you sign in again.
See [Releasing](docs/releasing.md#sideloading-a-build) for sideloading.

## Build from source

You need:

- Node.js 26 or later
- Tizen Studio Web CLI and a Certificate Manager security profile, for packaging
- A running Silo server for sign-in, browsing and playback validation
- A Samsung TV in Developer Mode, or the Samsung TV simulator, for runtime checks

```sh
npm ci
npx playwright install chromium   # browser for the screen tests
npm run build
```

`scripts/build.mjs` stages `app/` into `dist/wgt/` and emits `js/main.js` and `js/main.css`.
The bundle's app version comes from `app/config.xml`, or from the checked-out `vX.Y.Z` release tag when `app/config.xml` holds its `0.0.1` placeholder.

Tizen 8.0 uses Chromium 108 ([Samsung web engine specifications](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)).
TypeScript checks ES2022 and DOM code in strict mode; tests additionally load Node types.
esbuild emits a classic script targeting `chrome108`.
Neither step supplies missing browser APIs or CSS support.

### Test

`npm test` runs both strict type checks, the production build, native contract/session/player tests and Playwright screen/composition tests.
See [test/README.md](test/README.md) for the test boundaries, and [Samsung simulator evidence](docs/evidence/simulator-evidence.md) for the simulator recipe, signed-package identity checks and Apple TV comparisons.

### Sign, package, and release

Packaging signs `dist/Sauger.wgt` with a local Tizen Studio Certificate Manager security profile (`export TIZEN_SECURITY_PROFILE="YourProfileName" && ./scripts/build-wgt.sh`).
Keep certificates, profile XML, and passwords outside Git.
CI packages PR and `main` builds with the Tizen SDK public distributor certificate (`.github/workflows/tizen-build.yml`), and the Release workflow tags `vX.Y.Z` and publishes `Sauger.wgt` on GitHub Releases; see [Releasing](docs/releasing.md) for signing and sideloading details.

For repository layout, canonical domain terms, and documentation pointers, see [AGENTS.md](AGENTS.md) and [GLOSSARY.md](GLOSSARY.md).

## Contributing

Right now, the most helpful way to contribute is a clear, accurate issue.
Pull requests are welcome when accompanied by an issue; we close other pull requests without review.
See [CONTRIBUTING.md](CONTRIBUTING.md) for issue guidelines, validation steps, and pull request conventions, and [docs/reporting-bugs.md](docs/reporting-bugs.md) for where to find your TV model, Sauger version, and the player's **Stats** tab.

Problems with the server or its API belong in [silo-server](https://github.com/Silo-Server/silo-server/issues/new/choose), not here.

## Credits

- **Auger.** Sauger is built on [Auger](https://github.com/Artic0din/Auger-Tizen). You can [support its author](https://buymeacoffee.com/plaintextlab).
- **Silo.** Sauger is an independent client for [Silo](https://siloserver.org).
- **Silo's TV apps.** The interface follows Silo's [Skyline design guide](https://github.com/Silo-Server/silo-apple/blob/main/docs/skyline-design-guide.md).
  Behavior is ported from [silo-apple](https://github.com/Silo-Server/silo-apple) and compared with [silo-android](https://github.com/Silo-Server/silo-android).

## License and trademarks

Sauger is licensed under `AGPL-3.0-or-later`; see [LICENSE](LICENSE).
An additional permission under AGPL section 7 allows combining it with platform SDKs; see [PLATFORM-EXCEPTION.md](PLATFORM-EXCEPTION.md).

Silo and the Silo logo are trademarks of Silo Media L.L.C.

The Sauger mark and wordmark are this project's own artwork.
[TRADEMARK.md](TRADEMARK.md) summarizes Sauger's trademark notice and links to Silo's canonical policy.

Samsung, Tizen, Apple TV, TMDB and other names belong to their owners.
Third-party code, fonts and marks retain their own licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
