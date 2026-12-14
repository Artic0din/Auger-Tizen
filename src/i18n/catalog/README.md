# Translation Catalogs

Run `npm run sync:translations -- <silo-translations-commit-or-tag>` to refresh catalogs (never sync a moving branch). Passing `--languages` deletes unlisted language files.

- Per-language trimming keeps only keys referenced in `src/` (saving ~5 MB in `Sauger.wgt`) and is verified by `test/native/settingsStrings.test.ts` and `test/native/translationSync.test.ts`.
- `settings.skipIntervals.footerVideo` comes from `silo-android` because Apple's copy names the Siri Remote.
