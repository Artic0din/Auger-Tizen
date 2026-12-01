import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { nodeTestArgs, tryLock } from "../../scripts/run-ui-tests.ts";

function lockPath(): string {
  return join(mkdtempSync(join(tmpdir(), "ui-lock-test-")), "suite.lock");
}

test("a free lock is taken and records its owner", () => {
  const lock = lockPath();
  assert.equal(tryLock(lock, 4242, "/work/a"), undefined);
  assert.deepEqual(JSON.parse(readFileSync(join(lock, "owner.json"), "utf8")), { pid: 4242, cwd: "/work/a" });
});

test("a lock held by a running suite makes the next one wait", () => {
  const lock = lockPath();
  assert.equal(tryLock(lock, process.pid, "/work/a"), undefined);
  assert.deepEqual(tryLock(lock, 4243, "/work/b"), { pid: process.pid, cwd: "/work/a" });
});

test("a lock left by a suite that exited is taken over", async () => {
  const lock = lockPath();
  const exited = spawn(process.execPath, ["-e", ""]);
  const pid = exited.pid ?? 0;
  await new Promise((resolve) => exited.on("exit", resolve));
  mkdirSync(lock);
  writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid, cwd: "/work/a" }));
  assert.equal(tryLock(lock, 4244, "/work/b"), undefined);
  assert.equal(JSON.parse(readFileSync(join(lock, "owner.json"), "utf8")).pid, 4244);
});

test("a just-made lock without an owner yet is treated as held", () => {
  const lock = lockPath();
  mkdirSync(lock);
  assert.deepEqual(tryLock(lock, 4245, "/work/b"), { pid: 0, cwd: "unknown" });
});

const NODE_TEST = ["--test", "--test-concurrency=2", "--test-timeout=60000"];

test("no arguments run every UI spec", () => {
  assert.deepEqual(nodeTestArgs([]), [...NODE_TEST, "test/ui/*.test.ts"]);
});

test("options alone still run every UI spec, after the options", () => {
  assert.deepEqual(nodeTestArgs(["--test-only"]), [...NODE_TEST, "--test-only", "test/ui/*.test.ts"]);
});

test("named specs run alone", () => {
  assert.deepEqual(
    nodeTestArgs(["--test-only", "test/ui/clock.test.ts", "test/ui/pin.test.ts"]),
    [...NODE_TEST, "--test-only", "test/ui/clock.test.ts", "test/ui/pin.test.ts"],
  );
});

test("a .ts value taken by an option is not a spec", () => {
  assert.deepEqual(
    nodeTestArgs(["--test-name-pattern", "foo.ts"]),
    [...NODE_TEST, "--test-name-pattern", "foo.ts", "test/ui/*.test.ts"],
  );
});

test("a UI spec after a flag still runs alone", () => {
  assert.deepEqual(nodeTestArgs(["--test-only", "test/ui/clock.test.ts"]), [...NODE_TEST, "--test-only", "test/ui/clock.test.ts"]);
});
