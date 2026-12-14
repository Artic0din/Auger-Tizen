#!/usr/bin/env node
// Turn one `window.__saugerHardwareProbe.run()` report into a verdict per open hardware issue.
//
// Usage:
//   node scripts/run-s95c-probe.mjs --input <report.json> [--json]
//   node scripts/run-s95c-probe.mjs --cdp http://127.0.0.1:9222 [--json]
//
// --input reads a saved report. --cdp evaluates the probe in the Sauger page behind a forwarded
// Web Inspector port on the TV. Output names only the TV model and Tizen version, never URLs,
// hosts, firmware or error text that could carry them.

import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

export const PASS = "PASS";
export const BLOCKED = "BLOCKED-BY-PLATFORM";
export const LIVE = "NEEDS-LIVE-PLAYBACK";
const PROBE_EXPRESSION = "JSON.stringify(window.__saugerHardwareProbe.run())";
const CDP_TIMEOUT_MS = 10000;

/** Strip anything that could identify a server, network, local path or credential from text read off the TV. */
export function sanitize(text) {
    return String(text)
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]")
        .replace(/(?:[A-Za-z]:\\|\/(?:Users|home|tmp|var|etc|opt|private)\/)[^\s'",)]+/g, "[path]")
        .replace(/\[?[0-9a-fA-F]{0,4}(?::[0-9a-fA-F]{0,4}){2,7}\]?(?::\d+)?/g, "[address]")
        .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, "[address]")
        .replace(/\b(?:[a-zA-Z0-9-]+\.)+(?:local|lan|home|internal|arpa|com|net|org|io|dev|tv|app|co|au)(?::\d+)?\b/gi, "[host]")
        .replace(/\b[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[redacted]")
        .replace(/\b[A-Za-z0-9_-]{24,}\b/g, "[redacted]")
        .slice(0, 80);
}

function hasMethods(report, names) {
    const methods = new Set(report.avplaySurface.methods);
    return report.avplaySurface.present && names.every((name) => methods.has(name));
}

function missingMethods(report, names) {
    if (!report.avplaySurface.present) return "AVPlay is absent";
    const methods = new Set(report.avplaySurface.methods);
    return `AVPlay lacks ${names.filter((name) => !methods.has(name)).join(", ")}`;
}

function tizenMajor(report) {
    const major = Number.parseInt(String(report.device.tizenVersion ?? ""), 10);
    return Number.isFinite(major) ? major : null;
}

/** Validate the probe report shape before trusting any field in it. */
export function assertReport(report) {
    const ok = report !== null && typeof report === "object"
        && typeof report.device === "object" && report.device !== null
        && typeof report.youtubeHandoff === "object" && report.youtubeHandoff !== null
        && typeof report.voiceSearch === "object" && report.voiceSearch !== null
        && Array.isArray(report.voiceSearch.webapisVoiceInteraction)
        && Array.isArray(report.voiceSearch.tizenVoiceControl)
        && typeof report.avplaySurface === "object" && report.avplaySurface !== null
        && Array.isArray(report.avplaySurface.methods);
    if (!ok) throw new Error("input is not a window.__saugerHardwareProbe.run() report");
    return report;
}

/** One row per issue: the capability the probe can see, and what it says about the issue. */
export function evaluate(report) {
    assertReport(report);
    const rows = [];
    const add = (issue, capability, verdict, evidence) => rows.push({ issue, capability, verdict, evidence });

    const major = tizenMajor(report);
    add(14, "Tizen 8.0+ hardware", major !== null && major >= 8 ? PASS : BLOCKED,
        major === null ? "Tizen version not reported" : `Tizen ${sanitize(report.device.tizenVersion)}`);

    const syncMethods = ["play", "pause", "seekTo", "getCurrentTime"];
    add(54, "AVPlay sync controls for Watch Together", hasMethods(report, syncMethods) ? LIVE : BLOCKED,
        hasMethods(report, syncMethods) ? "sync controls present; synchronized playback needs a live party" : missingMethods(report, syncMethods));

    const trackMethods = ["getTotalTrackInfo", "setSelectTrack"];
    add(989, "AVPlay HLS subtitle rendition tracks", hasMethods(report, trackMethods) ? LIVE : BLOCKED,
        hasMethods(report, trackMethods) ? "track APIs present; rendition playlists need a live stream" : missingMethods(report, trackMethods));

    const voice = report.voiceSearch;
    const voiceApis = [
        voice.webapisVoiceInteraction.length > 0 && "webapis.voiceinteraction",
        voice.tizenVoiceControl.length > 0 && "tizen.voicecontrol",
        voice.webkitSpeechRecognition === true && "webkitSpeechRecognition",
    ].filter(Boolean);
    add(1070, "Voice search input API", voiceApis.length > 0 ? PASS : BLOCKED,
        voiceApis.length > 0 ? voiceApis.join(", ") : "no voice API exposed to web apps");

    const yt = report.youtubeHandoff;
    const ytApiReady = yt.installed === true && yt.launchAppControlApiPresent === true;
    let ytVerdict = BLOCKED;
    let ytEvidence;
    if (ytApiReady && yt.launchPrivilegeDeclaredInRelease === true) {
        ytVerdict = LIVE;
        ytEvidence = "YouTube installed and launchAppControl present; cold/warm launch needs live probeYouTube() check";
    } else if (ytApiReady) {
        ytVerdict = LIVE;
        ytEvidence = "YouTube installed and launchAppControl present; release build lacks launch privilege, needs diagnostic build live test";
    } else if (yt.error !== undefined) {
        ytEvidence = "YouTube lookup threw";
    } else if (yt.installed !== true) {
        ytEvidence = "YouTube app not installed";
    } else {
        ytEvidence = "launchAppControl unavailable";
    }
    add(1072, "YouTube app handoff", ytVerdict, ytEvidence);

    const secondaryMethods = ["setSilentSubtitle", "getCurrentTime"];
    add(1077, "Secondary subtitles beside AVPlay tracks", hasMethods(report, secondaryMethods) ? LIVE : BLOCKED,
        hasMethods(report, secondaryMethods) ? "silent-subtitle clock present; timing and placement need live playback" : missingMethods(report, secondaryMethods));

    add(846, "Navigation frame timing", LIVE, "the probe cannot time frames; measure row and top-bar moves on the TV");
    return rows;
}

export function device(report) {
    assertReport(report);
    return {
        model: report.device.model === null || report.device.model === undefined ? null : sanitize(report.device.model),
        tizenVersion: report.device.tizenVersion === null || report.device.tizenVersion === undefined ? null : sanitize(report.device.tizenVersion),
    };
}

export function markdown(report) {
    const { model, tizenVersion } = device(report);
    const lines = [
        `S95C hardware probe: ${model ?? "unknown model"}, Tizen ${tizenVersion ?? "unknown"}`,
        "",
        "| Issue | Capability | Verdict | Evidence |",
        "| --- | --- | --- | --- |",
    ];
    for (const row of evaluate(report)) {
        lines.push(`| #${row.issue} | ${row.capability} | ${row.verdict} | ${row.evidence.replaceAll("|", "/")} |`);
    }
    return lines.join("\n");
}

export function json(report) {
    return JSON.stringify({ device: device(report), verdicts: evaluate(report) }, null, 2);
}

/** Evaluate the probe in the first inspectable page behind a Chromium DevTools HTTP endpoint. */
export async function readReportOverCdp(endpoint, { fetchImpl = globalThis.fetch, WebSocketImpl = globalThis.WebSocket, timeoutMs = CDP_TIMEOUT_MS } = {}) {
    const base = new URL(endpoint);
    if (base.protocol !== "http:" && base.protocol !== "https:") throw new Error("--cdp must be an http(s) DevTools endpoint");
    if (typeof WebSocketImpl !== "function") throw new Error("this Node has no WebSocket; use Node 22 or later");
    const controller = new AbortController();
    let fetchTimer;
    let targets;
    try {
        targets = await Promise.race([
            (async () => {
                const response = await fetchImpl(new URL("/json", base), { signal: controller.signal });
                if (!response.ok) throw new Error(`DevTools endpoint answered HTTP ${response.status}`);
                return await response.json();
            })(),
            new Promise((_, reject) => {
                fetchTimer = setTimeout(() => {
                    controller.abort();
                    reject(new Error("DevTools endpoint did not answer in time"));
                }, timeoutMs);
            }),
        ]);
    } finally {
        clearTimeout(fetchTimer);
    }
    const page = Array.isArray(targets) ? targets.find((t) => t?.type === "page" && typeof t.webSocketDebuggerUrl === "string") : undefined;
    if (page === undefined) throw new Error("no inspectable page; is Sauger open on the TV?");
    // The TV reports its own address; reach the page through the forwarded host:port instead.
    const socketUrl = new URL(page.webSocketDebuggerUrl);
    socketUrl.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    socketUrl.hostname = base.hostname;
    socketUrl.port = base.port;

    const socket = new WebSocketImpl(socketUrl.href);
    try {
        const value = await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("DevTools did not answer in time")), timeoutMs);
            const done = (fn, arg) => { clearTimeout(timer); fn(arg); };
            socket.addEventListener("error", () => done(reject, new Error("DevTools connection failed")));
            socket.addEventListener("close", () => done(reject, new Error("DevTools connection closed")));
            socket.addEventListener("open", () => {
                try {
                    socket.send(JSON.stringify({
                        id: 1,
                        method: "Runtime.evaluate",
                        params: { expression: PROBE_EXPRESSION, returnByValue: true },
                    }));
                } catch (sendError) {
                    done(reject, sendError instanceof Error ? sendError : new Error("DevTools send failed"));
                }
            });
            socket.addEventListener("message", (event) => {
                let message;
                try { message = JSON.parse(String(event.data)); } catch { return; }
                if (message.id !== 1) return;
                if (message.error !== undefined || message.result?.exceptionDetails !== undefined) {
                    done(reject, new Error("the probe threw; is this an Sauger build with window.__saugerHardwareProbe?"));
                } else if (typeof message.result?.result?.value !== "string") {
                    done(reject, new Error("the probe returned no report"));
                } else {
                    done(resolve, message.result.result.value);
                }
            });
        });
        return JSON.parse(value);
    } finally {
        socket.close();
    }
}

export function parseArgs(argv) {
    const options = { input: null, cdp: null, json: false };
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--json") options.json = true;
        else if ((arg === "--input" || arg === "--cdp") && i + 1 < argv.length) options[arg.slice(2)] = argv[++i];
        else throw new Error(`unknown or incomplete argument: ${sanitize(arg)}`);
    }
    if ((options.input === null) === (options.cdp === null)) throw new Error("pass exactly one of --input <path> or --cdp <url>");
    return options;
}

export async function main(argv, { stdout = process.stdout, stderr = process.stderr, readReport = readReportOverCdp } = {}) {
    let options;
    try {
        options = parseArgs(argv);
    } catch (error) {
        stderr.write(`${error.message}\nUsage: node scripts/run-s95c-probe.mjs (--input <report.json> | --cdp <url>) [--json]\n`);
        return 2;
    }
    let report;
    try {
        if (options.input !== null) {
            let raw;
            try {
                raw = await readFile(options.input, "utf8");
            } catch (readError) {
                const code = readError && typeof readError === "object" && "code" in readError ? String(readError.code) : "read error";
                throw new Error(`could not read input report (${code})`);
            }
            report = JSON.parse(raw);
        } else {
            report = await readReport(options.cdp);
        }
        stdout.write(`${options.json ? json(report) : markdown(report)}\n`);
        return 0;
    } catch (error) {
        // Error text can quote the endpoint or file contents, so only a sanitized summary is printed.
        stderr.write(`probe failed: ${sanitize(error instanceof Error ? error.message : error)}\n`);
        return 1;
    }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
    process.exitCode = await main(process.argv.slice(2));
}
