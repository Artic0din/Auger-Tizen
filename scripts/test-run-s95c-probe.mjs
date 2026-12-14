import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
    BLOCKED, LIVE, PASS, evaluate, json, main, markdown, parseArgs, readReportOverCdp, sanitize,
} from "./run-s95c-probe.mjs";

const AVPLAY_METHODS = ["close", "getCurrentTime", "getTotalTrackInfo", "open", "pause", "play", "seekTo", "setSelectTrack", "setSilentSubtitle", "setSpeed"];

function s95c(changes = {}) {
    return {
        probedAtIso: "2026-12-06T08:00:00.000Z",
        device: { model: "QA65S95CAWXXY", modelCode: "23_PONTUSM_OLED", firmware: "T-PTMAKUC-1234.5", tizenVersion: "7.0", hdrSupported: true, uhdPanel: true, audioOutputMode: "PCM" },
        youtubeHandoff: { appId: "111299001912", installed: true, appVersion: "1.0", launchAppControlApiPresent: true, launchPrivilegeDeclaredInRelease: false },
        voiceSearch: { webapisVoiceInteraction: [], tizenVoiceControl: [], webkitSpeechRecognition: false },
        avplaySurface: { present: true, methods: AVPLAY_METHODS },
        platformCeilings: { smartHubPreviewApi: false, mdnsSocketApi: false },
        errors: {},
        ...changes,
    };
}

function verdicts(report) {
    return Object.fromEntries(evaluate(report).map((row) => [row.issue, row.verdict]));
}

test("every tracked issue gets exactly one verdict", () => {
    assert.deepEqual(evaluate(s95c()).map((row) => row.issue), [14, 54, 989, 1070, 1072, 1077, 846]);
});

test("an S95C with AVPlay, YouTube and no voice API maps to the expected verdicts", () => {
    const report = s95c({ device: { ...s95c().device, tizenVersion: "8.0" } });
    assert.deepEqual(verdicts(report), { 14: PASS, 54: LIVE, 989: LIVE, 1070: BLOCKED, 1072: LIVE, 1077: LIVE, 846: LIVE });
});

test("Watch Party sync controls do not require setSpeed", () => {
    const noSpeed = s95c({ avplaySurface: { present: true, methods: AVPLAY_METHODS.filter((m) => m !== "setSpeed") } });
    assert.equal(verdicts(noSpeed)[54], LIVE);
});

test("Tizen below 8 or unreported blocks the hardware beta", () => {
    assert.equal(verdicts(s95c())[14], BLOCKED);
    assert.equal(verdicts(s95c({ device: { ...s95c().device, tizenVersion: null } }))[14], BLOCKED);
    assert.equal(verdicts(s95c({ device: { ...s95c().device, tizenVersion: "9.0" } }))[14], PASS);
});

test("a missing AVPlay or missing methods block the playback issues and name what is missing", () => {
    const absent = evaluate(s95c({ avplaySurface: { present: false, methods: [] } }));
    for (const issue of [54, 989, 1077]) {
        const row = absent.find((r) => r.issue === issue);
        assert.equal(row.verdict, BLOCKED);
        assert.equal(row.evidence, "AVPlay is absent");
    }
    const noSilent = evaluate(s95c({ avplaySurface: { present: true, methods: AVPLAY_METHODS.filter((m) => m !== "setSilentSubtitle") } }));
    assert.deepEqual(noSilent.find((r) => r.issue === 1077), {
        issue: 1077, capability: "Secondary subtitles beside AVPlay tracks", verdict: BLOCKED, evidence: "AVPlay lacks setSilentSubtitle",
    });
    assert.equal(noSilent.find((r) => r.issue === 989).verdict, LIVE);
});

test("any voice API passes voice search", () => {
    for (const voiceSearch of [
        { webapisVoiceInteraction: ["setCallback"], tizenVoiceControl: [], webkitSpeechRecognition: false },
        { webapisVoiceInteraction: [], tizenVoiceControl: ["getVoiceControlClient"], webkitSpeechRecognition: false },
        { webapisVoiceInteraction: [], tizenVoiceControl: [], webkitSpeechRecognition: true },
    ]) {
        assert.equal(verdicts(s95c({ voiceSearch }))[1070], PASS);
    }
});

test("YouTube handoff needs the app and launchAppControl", () => {
    const yt = s95c().youtubeHandoff;
    const row = (youtubeHandoff) => evaluate(s95c({ youtubeHandoff })).find((r) => r.issue === 1072);
    assert.deepEqual([row({ ...yt, installed: false }).verdict, row({ ...yt, installed: false }).evidence], [BLOCKED, "YouTube app not installed"]);
    assert.deepEqual([row({ ...yt, launchAppControlApiPresent: false }).verdict, row({ ...yt, launchAppControlApiPresent: false }).evidence], [BLOCKED, "launchAppControl unavailable"]);
    assert.equal(row({ ...yt, installed: false, error: "NotFoundError: http://10.0.0.5/secret" }).evidence, "YouTube lookup threw");
});

test("a non-report input is rejected", () => {
    assert.throws(() => evaluate({ device: {} }), /not a window.__saugerHardwareProbe.run\(\) report/);
    assert.throws(() => evaluate(null), /not a/);
});

test("sanitize removes URLs, addresses, local paths, hostnames and long tokens", () => {
    assert.equal(sanitize("see http://192.168.1.71:8091/api/v2?token=abc"), "see [url]");
    assert.equal(sanitize("host 192.168.1.71:8091 down"), "host [address] down");
    assert.equal(sanitize("ipv6 [fe80::1]:9222 down"), "ipv6 [address] down");
    assert.equal(sanitize("host tv.local:7011 down"), "host [host] down");
    assert.equal(sanitize("open '/Users/alice/private/report.json'"), "open '[path]'");
    assert.equal(sanitize("bearer eyJhbGciOiJIUzI1NiJ9abcdefghijk"), "bearer [redacted]");
    assert.equal(sanitize("Tizen 9.0"), "Tizen 9.0");
    assert.equal(sanitize("x".repeat(200)).length <= 80, true);
});

test("markdown and JSON output carry the model and Tizen version but no firmware or model code", () => {
    const report = s95c({ device: { ...s95c().device, model: "QA65S95C http://10.0.0.9/x", tizenVersion: "8.0" } });
    const table = markdown(report);
    assert.match(table, /^S95C hardware probe: QA65S95C \[url\], Tizen 8\.0$/m);
    assert.match(table, /^\| #1072 \| YouTube app handoff \| NEEDS-LIVE-PLAYBACK \| /m);
    const parsed = JSON.parse(json(report));
    assert.deepEqual(parsed.device, { model: "QA65S95C [url]", tizenVersion: "8.0" });
    assert.equal(parsed.verdicts.length, 7);
    for (const text of [table, json(report)]) {
        assert.doesNotMatch(text, /T-PTMAKUC|PONTUSM|10\.0\.0\.9|https?:\/\//);
    }
});

test("arguments need exactly one source", () => {
    assert.deepEqual(parseArgs(["--input", "r.json"]), { input: "r.json", cdp: null, json: false });
    assert.deepEqual(parseArgs(["--cdp", "http://127.0.0.1:9222", "--json"]), { input: null, cdp: "http://127.0.0.1:9222", json: true });
    assert.throws(() => parseArgs([]), /exactly one/);
    assert.throws(() => parseArgs(["--input", "a", "--cdp", "b"]), /exactly one/);
    assert.throws(() => parseArgs(["--input"]), /incomplete/);
});

function sink() {
    const chunks = [];
    return { write: (text) => chunks.push(text), text: () => chunks.join("") };
}

test("--input mode prints the table and exits 0", async () => {
    const dir = await mkdtemp(join(tmpdir(), "s95c-probe-"));
    try {
        const path = join(dir, "report.json");
        await writeFile(path, JSON.stringify(s95c()));
        const stdout = sink();
        assert.equal(await main(["--input", path], { stdout, stderr: sink() }), 0);
        assert.match(stdout.text(), /\| #846 \| Navigation frame timing \| NEEDS-LIVE-PLAYBACK \|/);
        const bad = join(dir, "bad.json");
        await writeFile(bad, "{}");
        const stderr = sink();
        assert.equal(await main(["--input", bad], { stdout: sink(), stderr }), 1);
        assert.match(stderr.text(), /not a window/);
    } finally {
        await rm(dir, { recursive: true, force: true });
    }
});

test("--input missing file never leaks local path in stderr", async () => {
    const stderr = sink();
    const status = await main(["--input", "/Users/alice/secret-dir/missing.json"], { stdout: sink(), stderr });
    assert.equal(status, 1);
    assert.match(stderr.text(), /could not read input report \(ENOENT\)/);
    assert.doesNotMatch(stderr.text(), /alice|secret-dir|missing\.json/);
});

test("--cdp failures print a sanitized message and never the endpoint", async () => {
    const stderr = sink();
    const status = await main(["--cdp", "http://10.1.2.3:9222"], {
        stdout: sink(), stderr, readReport: async () => { throw new Error("connect ECONNREFUSED 10.1.2.3:9222"); },
    });
    assert.equal(status, 1);
    assert.equal(stderr.text(), "probe failed: connect ECONNREFUSED [address]\n");
});

class FakeSocket {
    static instances = [];
    constructor(url) {
        this.url = url;
        this.listeners = {};
        this.sent = [];
        this.closed = false;
        FakeSocket.instances.push(this);
        queueMicrotask(() => this.emit("open", {}));
    }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    emit(type, event) { for (const fn of this.listeners[type] ?? []) fn(event); }
    send(text) {
        const message = JSON.parse(text);
        this.sent.push(message);
        queueMicrotask(() => {
            this.emit("message", { data: JSON.stringify({ method: "Runtime.consoleAPICalled" }) });
            this.emit("message", { data: JSON.stringify(FakeSocket.reply(message)) });
        });
    }
    close() { this.closed = true; }
}

function fakeFetch(targets, status = 200) {
    const calls = [];
    const fetchImpl = async (url) => { calls.push(String(url)); return { ok: status === 200, status, json: async () => targets }; };
    return { fetchImpl, calls };
}

test("--cdp evaluates the probe through the forwarded port and returns the report", async () => {
    FakeSocket.instances = [];
    FakeSocket.reply = (message) => ({ id: message.id, result: { result: { type: "string", value: JSON.stringify(s95c()) } } });
    const { fetchImpl, calls } = fakeFetch([
        { type: "service_worker", webSocketDebuggerUrl: "ws://tv.local:7011/devtools/page/sw" },
        { type: "page", webSocketDebuggerUrl: "ws://tv.local:7011/devtools/page/ABC" },
    ]);
    const report = await readReportOverCdp("http://127.0.0.1:9222", { fetchImpl, WebSocketImpl: FakeSocket });
    assert.deepEqual(report, s95c());
    assert.deepEqual(calls, ["http://127.0.0.1:9222/json"]);
    const [socket] = FakeSocket.instances;
    assert.equal(socket.url, "ws://127.0.0.1:9222/devtools/page/ABC");
    assert.deepEqual(socket.sent, [{ id: 1, method: "Runtime.evaluate", params: { expression: "JSON.stringify(window.__saugerHardwareProbe.run())", returnByValue: true } }]);
    assert.equal(socket.closed, true);
});

test("--cdp reports a thrown probe, a missing page and a bad endpoint", async () => {
    FakeSocket.reply = (message) => ({ id: message.id, result: { result: { type: "object" }, exceptionDetails: { text: "Uncaught" } } });
    const page = [{ type: "page", webSocketDebuggerUrl: "ws://tv.local:7011/devtools/page/ABC" }];
    await assert.rejects(readReportOverCdp("http://127.0.0.1:9222", { fetchImpl: fakeFetch(page).fetchImpl, WebSocketImpl: FakeSocket }), /the probe threw/);
    await assert.rejects(readReportOverCdp("http://127.0.0.1:9222", { fetchImpl: fakeFetch([]).fetchImpl, WebSocketImpl: FakeSocket }), /no inspectable page/);
    await assert.rejects(readReportOverCdp("http://127.0.0.1:9222", { fetchImpl: fakeFetch(page, 500).fetchImpl, WebSocketImpl: FakeSocket }), /HTTP 500/);
    await assert.rejects(readReportOverCdp("file:///etc/passwd", { fetchImpl: fakeFetch(page).fetchImpl, WebSocketImpl: FakeSocket }), /http\(s\)/);
});

test("--cdp clears TV port when forwarded endpoint uses default port and enforces fetch timeout", async () => {
    FakeSocket.instances = [];
    FakeSocket.reply = (message) => ({ id: message.id, result: { result: { type: "string", value: JSON.stringify(s95c()) } } });
    const page = [{ type: "page", webSocketDebuggerUrl: "ws://tv.local:7011/devtools/page/ABC" }];
    await readReportOverCdp("http://127.0.0.1", { fetchImpl: fakeFetch(page).fetchImpl, WebSocketImpl: FakeSocket });
    assert.equal(FakeSocket.instances[0].url, "ws://127.0.0.1/devtools/page/ABC");

    const stalledFetch = (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(new Error("aborted")));
    });
    await assert.rejects(
        readReportOverCdp("http://127.0.0.1:9222", { fetchImpl: stalledFetch, WebSocketImpl: FakeSocket, timeoutMs: 20 }),
        /did not answer in time/,
    );
});

test("--cdp times out when DevTools never answers", async () => {
    class SilentSocket extends FakeSocket { send() {} }
    const page = [{ type: "page", webSocketDebuggerUrl: "ws://tv.local:7011/devtools/page/ABC" }];
    await assert.rejects(readReportOverCdp("http://127.0.0.1:9222", { fetchImpl: fakeFetch(page).fetchImpl, WebSocketImpl: SilentSocket, timeoutMs: 20 }), /did not answer/);
});
