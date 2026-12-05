# Test Gotchas

Run commands live in `package.json`; UI runner lock/concurrency mechanics live in `scripts/run-ui-tests.ts`.

- **Fake clock pitfall:** `openTv` installs a running browser clock, so `fastForward` alone lets host wall time consume deadlines between jumps. Call `pauseTvClock(tv)` before starting an exact deadline or mid-animation check, then advance explicitly with `tv.jump(ms)` or `page.clock.runFor(ms)`.
- **Flake hunting:** run UI tests with `SILO_REPLY_JITTER_MS=150` (`test/ui/support/tv.ts`).
- **Player captures:** set `PLAYER_CAPTURE_DIR` to a path outside the repository.
- **Proof boundary:** desktop Chromium + fake AVPlay validate logic and DOM behavior, not Chromium 108 rendering, real AVPlay audio/video, or Samsung TV IME behavior; verify hardware separately per [docs/evidence/simulator-evidence.md](../docs/evidence/simulator-evidence.md).
