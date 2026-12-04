// Static repository invariants that replace prose-only rules in AGENTS.md and docs/.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SETTINGS_KEYS } from "../../src/contracts/v2/settings.ts";
import { CLIENT_FEATURES, clientCapabilities, playbackContext } from "../../src/player/capabilities.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

function walkFiles(dir: string, extension: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "fixtures") continue;
            found.push(...walkFiles(full, extension));
        } else if (entry.name.endsWith(extension)) {
            found.push(full);
        }
    }
    return found.sort();
}

/**
 * Strip comments from TypeScript/JavaScript source while preserving newlines.
 * When `blankStrings` is true, string and template literal text is replaced with spaces
 * (while keeping `${...}` expressions inside template literals intact as code).
 */
function stripSource(source: string, blankStrings: boolean): string {
    const out: string[] = [];
    let i = 0;
    const len = source.length;
    const templateDepths: number[] = [];

    const pushSpaceOrNewline = (ch: string): void => {
        out.push(ch === "\n" ? "\n" : " ");
    };

    const readTemplateChunk = (): void => {
        while (i < len) {
            const ch = source[i]!;
            if (ch === "\\") {
                pushSpaceOrNewline(ch);
                i++;
                if (i < len) {
                    pushSpaceOrNewline(source[i]!);
                    i++;
                }
                continue;
            }
            if (ch === "`") {
                out.push("`");
                i++;
                return;
            }
            if (ch === "$" && source[i + 1] === "{") {
                out.push("${");
                i += 2;
                templateDepths.push(1);
                return;
            }
            if (blankStrings) pushSpaceOrNewline(ch);
            else out.push(ch);
            i++;
        }
    };

    while (i < len) {
        const ch = source[i]!;
        const next = source[i + 1];

        // Line comment
        if (ch === "/" && next === "/") {
            while (i < len && source[i] !== "\n") {
                out.push(" ");
                i++;
            }
            continue;
        }
        // Block comment
        if (ch === "/" && next === "*") {
            out.push("  ");
            i += 2;
            while (i < len && !(source[i] === "*" && source[i + 1] === "/")) {
                pushSpaceOrNewline(source[i]!);
                i++;
            }
            if (i < len) {
                out.push("  ");
                i += 2;
            }
            continue;
        }
        // Single or double quoted string
        if (ch === "'" || ch === '"') {
            const quote = ch;
            out.push(quote);
            i++;
            while (i < len) {
                const c = source[i]!;
                if (c === "\\") {
                    if (blankStrings) {
                        pushSpaceOrNewline(c);
                        if (i + 1 < len) pushSpaceOrNewline(source[i + 1]!);
                    } else {
                        out.push(c);
                        if (i + 1 < len) out.push(source[i + 1]!);
                    }
                    i += 2;
                    continue;
                }
                if (c === quote) {
                    out.push(quote);
                    i++;
                    break;
                }
                if (blankStrings) pushSpaceOrNewline(c);
                else out.push(c);
                i++;
            }
            continue;
        }
        // Template literal start
        if (ch === "`") {
            out.push("`");
            i++;
            readTemplateChunk();
            continue;
        }
        // Track braces inside template `${...}` expressions
        if (templateDepths.length > 0) {
            if (ch === "{") {
                templateDepths[templateDepths.length - 1] = templateDepths[templateDepths.length - 1]! + 1;
            } else if (ch === "}") {
                const depth = templateDepths[templateDepths.length - 1]! - 1;
                if (depth === 0) {
                    templateDepths.pop();
                    out.push("}");
                    i++;
                    readTemplateChunk();
                    continue;
                }
                templateDepths[templateDepths.length - 1] = depth;
            }
        }
        out.push(ch);
        i++;
    }
    return out.join("");
}

function findViolations(files: readonly string[], pattern: RegExp, blankStrings: boolean, allowFiles: ReadonlySet<string> = new Set()): string[] {
    const hits: string[] = [];
    for (const file of files) {
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        if (allowFiles.has(rel)) continue;
        const stripped = stripSource(readFileSync(file, "utf8"), blankStrings);
        const lines = stripped.split("\n");
        for (let index = 0; index < lines.length; index++) {
            const line = lines[index]!;
            if (pattern.test(line)) {
                hits.push(`${rel}:${index + 1}: ${line.trim()}`);
            }
        }
    }
    return hits;
}

const srcFiles = walkFiles(join(ROOT, "src"), ".ts");
const testFiles = walkFiles(join(ROOT, "test"), ".ts");

test("no explicit `any` types appear in src/ or test/", () => {
    const anyPattern = /:\s*any\b|\bas\s+any\b|<any(?:\s*,|\s*>)|\bany\[\]/;
    const hits = findViolations([...srcFiles, ...testFiles], anyPattern, true);
    assert.deepEqual(hits, [], "explicit `any` is forbidden by strict TypeScript policy");
});

test("only src/platform.ts accesses localStorage or sessionStorage", () => {
    const hits = findViolations(srcFiles, /\b(?:localStorage|sessionStorage)\b/, true, new Set(["src/platform.ts"]));
    assert.deepEqual(hits, [], "credentials and state must go through Platform / SecretStore, not direct Web Storage");
});

test("only Platform and the Cloudflare diagnostics relay call global fetch directly", () => {
    const allow = new Set(["src/platform.ts", "src/ui/settings.ts"]);
    const hits = findViolations(srcFiles, /\b(?:window|globalThis)\.fetch\s*\(|(?<![.\w])fetch\s*\(/, true, allow);
    // Filter out local parameter/variable calls named `fetch(` inside files that receive a fetch function parameter.
    const realHits = hits.filter(hit => {
        const file = hit.split(":")[0]!;
        const content = stripSource(readFileSync(join(ROOT, file), "utf8"), true);
        // If the file defines a parameter/variable named `fetch`, bare `fetch(` is dependency injection, not global fetch.
        if (/\b(?:window|globalThis)\.fetch\s*\(/.test(hit)) return true;
        return !/\bfetch\s*(?::|=|,|\))/.test(content);
    });
    assert.deepEqual(realHits, [], "Silo API calls must go through NativeHttp / NativeSession");
});

test("i18n catalog lookups never cast or dynamically construct MessageKey values", () => {
    const castHits = findViolations(srcFiles, /\bas\s+MessageKey\b/, true);
    const dynamicCallHits = findViolations(srcFiles, /\btranslate(?:Tv)?\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+)/, false);
    assert.deepEqual([...castHits, ...dynamicCallHits], [], "dynamic keys break scripts/sync-translations.ts static key trimming");
});

test("TV UI never uses positive tabIndex for browser focus order", () => {
    const srcTabIndex = findViolations(srcFiles, /\btabIndex\s*=\s*[1-9]/, true);
    const html = readFileSync(join(ROOT, "app", "index.html"), "utf8");
    assert.doesNotMatch(html, /\btabindex="[1-9]/i, "app/index.html must not use positive tabindex");
    assert.deepEqual(srcTabIndex, [], "Samsung TV remotes rely on FocusHost/ScreenHost, not positive tabIndex order");
});

test("physical-x layout geometry stays confined to audited RTL-aware owners", () => {
    const allow = new Set([
        "src/ui/inlineAxis.ts",
        "src/ui/skylineScroll.ts",
        "src/ui/browseFocus.ts",
        "src/ui/skyline.ts",
    ]);
    const hits = findViolations(srcFiles, /\.getBoundingClientRect\(\)\.(?:left|right)\b|\.(?:offsetLeft|scrollLeft)\b/, true, allow);
    assert.deepEqual(hits, [], "use src/ui/inlineAxis.ts or src/ui/skylineScroll.ts instead of raw physical-x geometry");
});

test("subtitle caption overlay never writes innerHTML", () => {
    const hits = findViolations([join(ROOT, "src", "player", "subtitleView.ts")], /\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b/, true);
    assert.deepEqual(hits, [], "subtitleView.ts must render caption text via textContent only");
});

test("SETTINGS_KEYS excludes every setting AVPlay cannot honour", () => {
    const excluded = [
        "player.dolby_vision_enabled",
        "player.seek_cache_enabled",
        "player.buffer_ahead_seconds",
        "player.deinterlacing",
        "player.deinterlacing_field_rate",
        "player.lossless_audio",
        "player.truehd_atmos",
        "player.dtsx",
    ];
    const defined = new Set<string>(SETTINGS_KEYS);
    assert.deepEqual(excluded.filter(key => defined.has(key)), [], "AVPlay-excluded settings must never enter SETTINGS_KEYS");
});

test("API operations never call GET /history or embed /api/ in RequestSpec paths", () => {
    const apiFiles = walkFiles(join(ROOT, "src", "api"), ".ts");
    const historyHits = findViolations(apiFiles, /\bpath\s*:\s*["'`]\/history(?:["'`/?])/, false);
    const prefixHits = findViolations(apiFiles, /\bpath\s*:\s*["'`]\/api\//, false);
    assert.deepEqual([...historyHits, ...prefixHits], [], "RequestSpec.path must be a relative /api/v2 route and never use /history");
});

test("diagnostics relay worker and its shared test fixtures stay free of node: imports", () => {
    const relayFiles = [
        ...walkFiles(join(ROOT, "workers", "diagnostics-relay"), ".js"),
        ...walkFiles(join(ROOT, "test", "native", "fixtures", "diagnostics-relay"), ".js"),
    ];
    const hits = findViolations(relayFiles, /["']node:/, false);
    assert.deepEqual(hits, [], "diagnostics relay code and fixtures must remain browser/Worker-portable without node: imports");
});

test("playback capabilities and delivery contexts preserve Samsung AVPlay codec, HDR, and subtitle guardrails", () => {
    const hdrReport = { panel: { hdr10: true, hlg: false, dolbyVision: false }, preference: { hdrEnabled: true } };
    const cases = [
        clientCapabilities(),
        clientCapabilities(hdrReport, "1080p"),
        clientCapabilities(hdrReport, "2160p"),
    ];
    const dtsPattern = /^(?:dts|dca)/i;
    for (const cap of cases) {
        assert.deepEqual(
            cap.codecs_audio.filter(codec => dtsPattern.test(codec)),
            [],
            "Samsung Tizen 7.0+ must never advertise DTS or DCA audio codecs",
        );
        if (cap.hdr_details !== undefined) {
            assert.equal(cap.hdr_details.hdr10_plus, false, "HDR10+ stays unclaimed under single-boolean probe");
            assert.equal(cap.hdr_details.hlg, false, "HLG stays unclaimed under single-boolean probe");
            assert.deepEqual(cap.hdr_details.dolby_vision_profiles, [], "Samsung TVs do not support Dolby Vision");
        }
    }

    const ctx = playbackContext("QA77S95CAWXXY", "0.29.1", hdrReport);
    const originalHttp = ctx.deliveries.original_http;
    const hls = ctx.deliveries.hls;
    assert.ok(originalHttp !== undefined, "original_http delivery must be declared");
    assert.ok(hls !== undefined, "hls delivery must be declared");
    assert.equal(originalHttp.subtitles.embedded_text, false, "S95C ignores setSubtitlePosition on AVPlay-drawn text (#538)");
    const allFeatures = [
        ...CLIENT_FEATURES,
        ...(originalHttp.features ?? []),
        ...(hls.features ?? []),
    ];
    assert.deepEqual(
        allFeatures.filter(feature => /hls_.*subtitle_renditions/i.test(feature)),
        [],
        "HLS subtitle rendition features freeze or error on Samsung AVPlay (#650, #314)",
    );
    for (const delivery of Object.values(ctx.deliveries)) {
        if (delivery === undefined) continue;
        assert.deepEqual(
            [...delivery.audio_decode_codecs, ...delivery.audio_passthrough_codecs].filter(codec => dtsPattern.test(codec)),
            [],
            "delivery audio codecs must never advertise DTS or DCA",
        );
        assert.deepEqual(delivery.audio_passthrough_codecs, [], "Samsung TVs do not advertise audio passthrough");
    }
});
