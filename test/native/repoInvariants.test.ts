// Static repository invariants that replace prose-only rules in AGENTS.md and docs/.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { SETTINGS_KEYS } from "../../src/contracts/v2/settings.ts";
import { CLIENT_FEATURES, clientCapabilities, playbackContext } from "../../src/player/capabilities.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const REGEX_PRECEDING_KEYWORDS = new Set(["return", "throw", "case", "in", "of", "typeof", "void", "delete", "new", "yield", "await"]);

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

function canStartRegex(out: readonly string[]): boolean {
    let idx = out.length - 1;
    while (idx >= 0 && /\s/.test(out[idx]!)) idx--;
    if (idx < 0) return true;
    const ch = out[idx]!;
    if ("([{,;:=!&|?+-*%^~<>".includes(ch)) return true;
    if (/[a-zA-Z0-9_$]/.test(ch)) {
        let start = idx;
        while (start > 0 && /[a-zA-Z0-9_$]/.test(out[start - 1]!)) start--;
        return REGEX_PRECEDING_KEYWORDS.has(out.slice(start, idx + 1).join(""));
    }
    return false;
}

/**
 * Strip comments from TypeScript/JavaScript source while preserving newlines.
 * When `blankStrings` is true, string, template literal, and regex literal text is replaced
 * with spaces (keeping `${...}` expressions inside template literals intact as code).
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
        // Regex literal (must precede string/comment checks on inner characters)
        if (ch === "/" && next !== "/" && next !== "*" && canStartRegex(out)) {
            out.push("/");
            i++;
            let inCharClass = false;
            while (i < len) {
                const c = source[i]!;
                if (c === "\n") break;
                if (c === "\\") {
                    if (blankStrings) {
                        pushSpaceOrNewline(c);
                        if (i + 1 < len && source[i + 1] !== "\n") pushSpaceOrNewline(source[i + 1]!);
                    } else {
                        out.push(c);
                        if (i + 1 < len && source[i + 1] !== "\n") out.push(source[i + 1]!);
                    }
                    i += i + 1 < len && source[i + 1] !== "\n" ? 2 : 1;
                    continue;
                }
                if (c === "[") inCharClass = true;
                else if (c === "]") inCharClass = false;
                else if (c === "/" && !inCharClass) {
                    out.push("/");
                    i++;
                    break;
                }
                if (blankStrings) pushSpaceOrNewline(c);
                else out.push(c);
                i++;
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

function lineNumberAt(text: string, offset: number): number {
    let line = 1;
    for (let i = 0; i < offset; i++) {
        if (text[i] === "\n") line++;
    }
    return line;
}

/**
 * Live CSS text for Chromium 108 ban scans: block comments and quoted string interiors become
 * spaces (newlines kept), and CSS escapes decode to their characters so `colo\72-mix` still fails.
 */
function cssLiveForBanScan(source: string): string {
    const out: string[] = [];
    let i = 0;
    const pushBlank = (ch: string): void => {
        out.push(ch === "\n" ? "\n" : " ");
    };
    const decodeEscape = (): void => {
        // Consume `\` and either 1–6 hex digits (optional trailing whitespace) or one char.
        // Emit only the decoded character so identifiers stay contiguous for ban matching;
        // newlines elsewhere are preserved, so reported line numbers stay accurate.
        i++;
        if (i >= source.length) return;
        const hexStart = i;
        while (i < source.length && i - hexStart < 6 && /[0-9a-fA-F]/.test(source[i]!)) i++;
        if (i > hexStart) {
            out.push(String.fromCodePoint(Number.parseInt(source.slice(hexStart, i), 16)));
            // CSS allows any whitespace (including newline) to terminate a hex escape.
            if (i < source.length && /\s/.test(source[i]!)) {
                if (source[i] === "\r" && source[i + 1] === "\n") i += 2;
                else i++;
            }
            return;
        }
        const ch = source[i]!;
        if (ch === "\n" || ch === "\r") {
            // Line continuation: drop the escaped newline from the token stream.
            i++;
            if (ch === "\r" && source[i] === "\n") i++;
            return;
        }
        out.push(ch);
        i++;
    };
    while (i < source.length) {
        if (source[i] === "/" && source[i + 1] === "*") {
            out.push(" ", " ");
            i += 2;
            while (i < source.length) {
                const ch = source[i]!;
                if (ch === "*" && source[i + 1] === "/") {
                    out.push(" ", " ");
                    i += 2;
                    break;
                }
                pushBlank(ch);
                i++;
            }
            continue;
        }
        if (source[i] === "\"" || source[i] === "'") {
            const quote = source[i]!;
            out.push(quote);
            i++;
            while (i < source.length) {
                const ch = source[i]!;
                if (ch === "\\") {
                    pushBlank(ch);
                    i++;
                    if (i < source.length) {
                        pushBlank(source[i]!);
                        i++;
                    }
                    continue;
                }
                if (ch === quote) {
                    out.push(quote);
                    i++;
                    break;
                }
                pushBlank(ch);
                i++;
            }
            continue;
        }
        if (source[i] === "\\") {
            decodeEscape();
            continue;
        }
        out.push(source[i]!);
        i++;
    }
    return out.join("");
}

/**
 * Scan files against a regex and report `path:line` locations without echoing source lines
 * (preventing unrelated literals or tokens on a matching line from appearing in CI logs).
 */
function findViolations(files: readonly string[], pattern: RegExp, blankStrings: boolean, allowFiles: ReadonlySet<string> = new Set()): string[] {
    const flags = pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`;
    const hits: string[] = [];
    for (const file of files) {
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        if (allowFiles.has(rel)) continue;
        const stripped = stripSource(readFileSync(file, "utf8"), blankStrings);
        const re = new RegExp(pattern.source, flags);
        const seenLines = new Set<number>();
        for (const match of stripped.matchAll(re)) {
            const line = lineNumberAt(stripped, match.index);
            if (!seenLines.has(line)) {
                seenLines.add(line);
                hits.push(`${rel}:${line}`);
            }
        }
    }
    return hits;
}

function extractPrecedingParamList(stripped: string, openBrace: number): string | undefined {
    let i = openBrace - 1;
    while (i >= 0 && /\s/.test(stripped[i]!)) i--;
    if (i >= 1 && stripped[i] === ">" && stripped[i - 1] === "=") {
        i -= 2;
        while (i >= 0 && /\s/.test(stripped[i]!)) i--;
    }
    // Skip optional return-type annotation `: ReturnType` between `)` and `{` (or `=>`).
    let parenEnd = i;
    if (stripped[parenEnd] !== ")") {
        let angleDepth = 0;
        let braceDepth = 0;
        let bracketDepth = 0;
        let parenDepth = 0;
        let colonIdx = -1;
        for (let j = parenEnd; j >= Math.max(0, openBrace - 600); j--) {
            const ch = stripped[j]!;
            if (ch === ">") angleDepth++;
            else if (ch === "<" && angleDepth > 0) angleDepth--;
            else if (ch === "}") braceDepth++;
            else if (ch === "{") {
                if (braceDepth === 0) break;
                braceDepth--;
            } else if (ch === "]") bracketDepth++;
            else if (ch === "[" && bracketDepth > 0) bracketDepth--;
            else if (ch === ")") parenDepth++;
            else if (ch === "(") {
                if (parenDepth === 0) break;
                parenDepth--;
            } else if (ch === ";" && parenDepth === 0 && braceDepth === 0) break;
            else if (ch === ":" && angleDepth === 0 && braceDepth === 0 && bracketDepth === 0 && parenDepth === 0) {
                colonIdx = j;
                break;
            }
        }
        if (colonIdx === -1) return undefined;
        parenEnd = colonIdx - 1;
        while (parenEnd >= 0 && /\s/.test(stripped[parenEnd]!)) parenEnd--;
        if (stripped[parenEnd] !== ")") return undefined;
    }
    let depth = 1;
    let j = parenEnd - 1;
    while (j >= 0 && depth > 0) {
        if (stripped[j] === ")") depth++;
        else if (stripped[j] === "(") depth--;
        j--;
    }
    return depth === 0 ? stripped.slice(j + 2, parenEnd) : undefined;
}

/**
 * Check whether an identifier `fetch` at `offset` is shadowed by an enclosing function or
 * arrow-function parameter list (or local `const`/`let`/`var` declaration in the same block).
 */
function hasEnclosingFetchBinding(stripped: string, offset: number): boolean {
    const blockStarts: number[] = [];
    for (let i = 0; i < offset; i++) {
        const ch = stripped[i]!;
        if (ch === "{") blockStarts.push(i);
        else if (ch === "}") blockStarts.pop();
    }
    for (let idx = blockStarts.length - 1; idx >= 0; idx--) {
        const openBrace = blockStarts[idx]!;
        const blockPrefix = stripped.slice(openBrace + 1, offset);
        if (/\b(?:const|let|var)\s+(?:\{[^}]*\bfetch\b[^}]*\}|fetch\b)/.test(blockPrefix)) {
            return true;
        }
        const params = extractPrecedingParamList(stripped, openBrace);
        if (params !== undefined && /(?:^|[,{\s])fetch\s*(?:[?:=,}]|$)/.test(params)) {
            return true;
        }
    }
    return false;
}

function isInsideCall(stripped: string, offset: number, callee: string): boolean {
    const parenStarts: number[] = [];
    for (let i = 0; i < offset; i++) {
        const ch = stripped[i]!;
        if (ch === "(") parenStarts.push(i);
        else if (ch === ")") parenStarts.pop();
    }
    const calleeRe = new RegExp(`\\b${callee}\\s*$`);
    for (let idx = parenStarts.length - 1; idx >= 0; idx--) {
        const openParen = parenStarts[idx]!;
        const prefix = stripped.slice(Math.max(0, openParen - callee.length - 16), openParen);
        if (calleeRe.test(prefix)) return true;
    }
    return false;
}

const srcFiles = walkFiles(join(ROOT, "src"), ".ts");
const testFiles = walkFiles(join(ROOT, "test"), ".ts");

test("no explicit `any` types appear in src/ or test/", () => {
    const anyPattern = /:\s*any\b|\bas\s+any\b|<[^>\n]*\bany\b|\btype\s+\w+(?:<[^>\n]*>)?\s*=\s*(?:[^;\n]*[|&]\s*)?any\b|(?<!\|)\|\s*any\b|(?<!&)\&\s*any\b|\bany\s*(?:\|(?!\|)|&(?!&))|\bany\[\]/;
    const hits = findViolations([...srcFiles, ...testFiles], anyPattern, true);
    assert.deepEqual(hits, [], "explicit `any` is forbidden by strict TypeScript policy");
});

test("only src/platform.ts accesses localStorage or sessionStorage", () => {
    const hits = findViolations(srcFiles, /\b(?:localStorage|sessionStorage)\b/, true, new Set(["src/platform.ts"]));
    assert.deepEqual(hits, [], "credentials and state must go through Platform / SecretStore, not direct Web Storage");
});

test("only Platform and the Cloudflare diagnostics relay call global fetch directly", () => {
    const platformOnly = new Set(["src/platform.ts"]);
    const globalHits: string[] = [];
    for (const file of srcFiles) {
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        if (platformOnly.has(rel)) continue;
        const stripped = stripSource(readFileSync(file, "utf8"), true);
        let relayWindowFetchCount = 0;

        for (const match of stripped.matchAll(/\b(?:window|globalThis)\.fetch\s*\(/g)) {
            const line = lineNumberAt(stripped, match.index);
            if (rel === "src/ui/settings.ts" && isInsideCall(stripped, match.index, "sendDiagnosticsReportFor")) {
                relayWindowFetchCount++;
                continue;
            }
            globalHits.push(`${rel}:${line}`);
        }
        if (rel === "src/ui/settings.ts") {
            assert.equal(relayWindowFetchCount, 1, "src/ui/settings.ts must have only the single diagnostics relay window.fetch call");
        }

        for (const match of stripped.matchAll(/(?<![.\w])fetch\s*\(/g)) {
            if (!hasEnclosingFetchBinding(stripped, match.index)) {
                globalHits.push(`${rel}:${lineNumberAt(stripped, match.index)}`);
            }
        }
    }
    assert.deepEqual(globalHits, [], "Silo API calls must go through NativeHttp / NativeSession");
});

test("i18n catalog lookups never cast or dynamically construct MessageKey values", () => {
    const castHits = findViolations(srcFiles, /\bas\s+MessageKey\b/, true);
    const dynamicCallHits = findViolations(
        srcFiles,
        /\btranslate(?:Tv)?\s*\(\s*(?:`[^`]*\$\{|["'][^"']*["']\s*\+)/,
        false,
    );
    assert.deepEqual([...castHits, ...dynamicCallHits], [], "dynamic keys break scripts/sync-translations.ts static key trimming");
});

test("TV UI never reads server problem detail or title for on-screen copy", () => {
    // Problem schema and wire types may mention the fields; runtime UI/player code must not.
    const allow = new Set([
        "src/contracts/v2/wire.ts",
        "src/api/errors.ts",
    ]);
    const propertyHits = findViolations(srcFiles, /\.problem\??\.(?:detail|title)\b/, true, allow);
    const destructureHits = findViolations(
        srcFiles,
        /\{[^}\n]*\b(?:detail|title)\b[^}\n]*\}\s*=\s*[^\n]*\.problem\b/,
        true,
        allow,
    );
    assert.deepEqual(
        [...propertyHits, ...destructureHits],
        [],
        "map failures through errorState / local catalog keys; never echo problem.detail or problem.title on the TV",
    );
});

test("src/ never uses inline import() type or value references", () => {
    // Keep string/template contents so the path opener is visible. Require a literal
    // specifier so a property/type method named `import` is not mistaken for `import()`.
    const hits = findViolations(srcFiles, /(?<![\w.$])import\s*\(\s*["'`]/, false);
    assert.deepEqual(hits, [], "put imports at the top of the module instead of inline import(\"…\") types or dynamic import()");
});

test("non-retryable mutation RequestSpecs set replayAfterRefresh explicitly", () => {
    // Keep string literals: blanking them would hide `retry: "never"` and `replayAfterRefresh`.
    // Every non-GET retry:"never" block must choose true (domain-identity) or false (side-effecting).
    const apiFiles = walkFiles(join(ROOT, "src", "api"), ".ts").filter(file => !file.endsWith(`${sep}http.ts`));
    const hits: string[] = [];
    for (const file of apiFiles) {
        const stripped = stripSource(readFileSync(file, "utf8"), false);
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        for (const match of stripped.matchAll(/\bretry\s*:\s*["']never["']/g)) {
            const offset = match.index;
            let brace = -1;
            for (let i = offset; i >= 0; i--) {
                if (stripped[i] === "{") {
                    brace = i;
                    break;
                }
                if (stripped[i] === "}") break;
            }
            if (brace < 0) continue;
            let depth = 0;
            let end = -1;
            for (let j = brace; j < stripped.length; j++) {
                if (stripped[j] === "{") depth++;
                else if (stripped[j] === "}") {
                    depth--;
                    if (depth === 0) {
                        end = j;
                        break;
                    }
                }
            }
            if (end < 0) continue;
            const block = stripped.slice(brace, end + 1);
            if (/\bmethod\s*:\s*["']GET["']/.test(block)) continue;
            if (!/\bmethod\s*:/.test(block)) continue;
            if (/\breplayAfterRefresh\s*:\s*(?:true|false)\b/.test(block)) continue;
            hits.push(`${rel}:${lineNumberAt(stripped, offset)}`);
        }
    }
    assert.deepEqual(
        hits,
        [],
        "set replayAfterRefresh: false (or true for domain-identity playback) on every non-retryable mutation RequestSpec; session.call defaults mutations to no replay",
    );
});

test("subtitle search never assigns raw English sentences to message or status", () => {
    // Message/status must use named sentinels mapped in shown(). Ban non-empty string/template
    // literals on the RHS, and ban UPPER_SNAKE aliases whose string value is not mapped there.
    const stripped = stripSource(readFileSync(join(ROOT, "src", "player", "subtitleSearch.ts"), "utf8"), false);
    const mapped = new Set<string>();
    for (const match of stripped.matchAll(/\btext\s*===\s*([A-Z][A-Z0-9_]*)\b/g)) {
        mapped.add(match[1]!);
    }
    const stringConsts = new Map<string, string>();
    for (const match of stripped.matchAll(/\b(?:export\s+)?const\s+([A-Z][A-Z0-9_]*)\s*=\s*("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/g)) {
        const name = match[1]!;
        const raw = match[2]!;
        stringConsts.set(name, JSON.parse(raw.includes('"') ? raw : `"${raw.slice(1, -1)}"`) as string);
    }
    const hits: string[] = [];
    for (const [name, value] of stringConsts) {
        if (!/\s/.test(value)) continue;
        if (!mapped.has(name)) {
            hits.push(`src/player/subtitleSearch.ts:unmapped:${name}`);
        }
    }
    for (const match of stripped.matchAll(/\bthis\.(?:message|status)\s*=\s*([^;]+)/g)) {
        const rhs = match[1]!;
        const loc = `src/player/subtitleSearch.ts:${lineNumberAt(stripped, match.index)}`;
        for (const lit of rhs.matchAll(/`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g)) {
            const raw = lit[0]!;
            if (raw.startsWith("`")) {
                hits.push(loc);
                break;
            }
            const value = JSON.parse(raw.includes('"') ? raw : `"${raw.slice(1, -1)}"`) as string;
            if (value === "") continue;
            hits.push(loc);
            break;
        }
        for (const id of rhs.matchAll(/(?<![\w.])([A-Z][A-Z0-9_]*)\b/g)) {
            const name = id[1]!;
            const value = stringConsts.get(name);
            if (value === undefined) continue;
            if (!mapped.has(name)) hits.push(loc);
        }
    }
    assert.deepEqual(
        hits,
        [],
        "assign a named sentinel (or \"\") mapped in shown() via a subtitleSearch.* catalog key; do not put string/template literals or unmapped English aliases on this.message/this.status",
    );
});

test("src/ never hardcodes English Special N or S#:E# episode labels", () => {
    // Short codes belong in episodeLabel.ts via episodeCode + catalog keys (player.eyebrow.episode).
    // Catch templates and concatenation so English "S" + n + ":E" + n cannot bypass the ban.
    const hits = [
        ...findViolations(srcFiles, /`Special \$\{/, false),
        ...findViolations(srcFiles, /`S\$\{[^`]*\}:E\$\{/, false),
        ...findViolations(srcFiles, /["']Special ["']\s*\+/, false),
        ...findViolations(srcFiles, /["']S["']\s*\+[^;\n]*:E/, false),
    ];
    assert.deepEqual(hits, [], "format short episode labels through episodeCode in episodeLabel.ts, not English templates or concatenation");
});

test("src CSS never uses Chromium 108-unsupported color-mix, float:inline-end, or text-wrap:pretty", () => {
    // Comments may name the ban; live rules must not use the tokens (Tizen 8 / Chromium 108).
    const banned = /color-mix\s*\(|float\s*:\s*inline-end\b|text-wrap\s*:\s*pretty\b/gi;
    // Self-checks use a non-/g copy so assert.match is not tripped by lastIndex.
    const bannedOnce = /color-mix\s*\(|float\s*:\s*inline-end\b|text-wrap\s*:\s*pretty\b/i;
    // Self-check escape decoding: escaped banned tokens must still match after cssLiveForBanScan.
    assert.match(cssLiveForBanScan(".a{color:colo\\72-mix(red,blue)}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{color:colo\\72 -mix(red,blue)}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{color:colo\\72\n-mix(red,blue)}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{color:colo\\\nr-mix(red,blue)}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{float:inline\\2d end}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{float:inline\\-end}"), bannedOnce);
    assert.match(cssLiveForBanScan(".a{text-wrap:pretty}"), bannedOnce);
    // Self-check string blanking: banned tokens inside quotes (incl. escaped quotes) must not match.
    assert.doesNotMatch(cssLiveForBanScan('.a{content:"color-mix("}'), bannedOnce);
    assert.doesNotMatch(cssLiveForBanScan(".a{content:'float:inline-end'}"), bannedOnce);
    assert.doesNotMatch(cssLiveForBanScan('.a{content:"say \\"color-mix(\\""}'), bannedOnce);
    const cssFiles = [
        ...walkFiles(join(ROOT, "src"), ".css"),
        ...walkFiles(join(ROOT, "app"), ".css"),
    ];
    const hits: string[] = [];
    for (const file of cssFiles) {
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        const stripped = cssLiveForBanScan(readFileSync(file, "utf8"));
        const re = new RegExp(banned.source, banned.flags.includes("g") ? banned.flags : `${banned.flags}g`);
        const seen = new Set<number>();
        for (const match of stripped.matchAll(re)) {
            const line = lineNumberAt(stripped, match.index);
            if (!seen.has(line)) {
                seen.add(line);
                hits.push(`${rel}:${line}`);
            }
        }
    }
    assert.deepEqual(hits, [], "Chromium 108 lacks color-mix(), float:inline-end, and text-wrap:pretty; use fixed colors, physical floats with RTL overrides, or JS wrapping");
});

test("TV UI never uses positive tabIndex for browser focus order", () => {
    const srcTabIndex = findViolations(srcFiles, /\btabIndex\s*=\s*[1-9]/, true);
    const srcSetAttr = findViolations(srcFiles, /\bsetAttribute\s*\(\s*["']tabindex["']\s*,\s*["'][1-9]/i, false);
    const html = readFileSync(join(ROOT, "app", "index.html"), "utf8");
    assert.doesNotMatch(html, /\btabindex\s*=\s*["'][1-9]/i, "app/index.html must not use positive tabindex");
    assert.deepEqual([...srcTabIndex, ...srcSetAttr], [], "Samsung TV remotes rely on FocusHost/ScreenHost, not positive tabIndex order");
});

test("physical-x layout geometry stays confined to audited RTL-aware owners", () => {
    const allow = new Set([
        "src/ui/inlineAxis.ts",
        "src/ui/skylineScroll.ts",
        "src/ui/browseFocus.ts",
        "src/ui/skyline.ts",
    ]);
    const hits = findViolations(srcFiles, /\.getBoundingClientRect\(\)\.(?:left|right|x)\b|\.(?:offsetLeft|scrollLeft)\b/, true, allow);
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

test("bare docs/*.md paths in src/ and test/ TypeScript must exist in this repository", () => {
    // Include fixture trees (walkFiles skips them for other invariants). Skip only build deps.
    const walkTs = (dir: string): string[] => {
        const found: string[] = [];
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === "node_modules" || entry.name === "dist") continue;
                found.push(...walkTs(full));
            } else if (entry.name.endsWith(".ts")) {
                found.push(full);
            }
        }
        return found.sort();
    };
    const files = [...walkTs(join(ROOT, "src")), ...walkTs(join(ROOT, "test"))];
    // Bare docs/*.md only: skip URL/repo-qualified "/docs/" suffixes.
    const pattern = /(?<![A-Za-z0-9_./-])docs\/[A-Za-z0-9_./-]+\.md\b/g;
    const rootPrefix = ROOT.endsWith(sep) ? ROOT : `${ROOT}${sep}`;
    const missing: string[] = [];
    for (const file of files) {
        const rel = relative(ROOT, file).replaceAll("\\", "/");
        const source = readFileSync(file, "utf8");
        const seen = new Set<string>();
        for (const match of source.matchAll(pattern)) {
            const docPath = match[0]!;
            if (seen.has(docPath)) continue;
            seen.add(docPath);
            const resolved = resolve(ROOT, docPath);
            const underRoot = resolved === ROOT || resolved.startsWith(rootPrefix);
            let ok = false;
            if (underRoot && existsSync(resolved)) {
                try {
                    ok = statSync(resolved).isFile();
                } catch {
                    ok = false;
                }
            }
            if (!ok) missing.push(`${rel}:${lineNumberAt(source, match.index)}:${docPath}`);
        }
    }
    assert.deepEqual(
        missing,
        [],
        "bare docs/*.md citations must resolve to a real Markdown file under the Sauger tree; delete the citation or point at a real local doc (URLs and cross-repo docs are not bare docs/ paths)",
    );
});

test("src/api/ never embeds /history or /api/ path literals", () => {
    const apiFiles = walkFiles(join(ROOT, "src", "api"), ".ts");
    const historyHits = findViolations(apiFiles, /["'`]\/history(?:["'`/?])/, false);
    const prefixHits = findViolations(apiFiles, /["'`]\/api\//, false);
    assert.deepEqual(
        [...historyHits, ...prefixHits],
        [],
        "src/api/ string literals must not target /history or embed /api/ prefixes; use relative /api/v2 routes",
    );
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
    const defaultCap = clientCapabilities();
    const hdr1080 = clientCapabilities(hdrReport, "1080p");
    const hdr2160 = clientCapabilities(hdrReport, "2160p");
    const dtsPattern = /^(?:dts|dca)/i;

    for (const cap of [defaultCap, hdr1080, hdr2160]) {
        assert.deepEqual(
            cap.codecs_audio.filter(codec => dtsPattern.test(codec)),
            [],
            "Samsung Tizen 7.0+ must never advertise DTS or DCA audio codecs",
        );
    }
    assert.equal(defaultCap.hdr_details, undefined, "default capabilities without an HDR report must not advertise hdr_details");
    for (const cap of [hdr1080, hdr2160]) {
        assert.ok(cap.hdr_details !== undefined, "HDR10-capable panel with HDR enabled must report hdr_details");
        assert.equal(cap.hdr_details.hdr10, true, "HDR10-capable panel with HDR enabled must advertise hdr10");
        assert.equal(cap.hdr_details.hdr10_plus, false, "HDR10+ stays unclaimed under single-boolean probe");
        assert.equal(cap.hdr_details.hlg, false, "HLG stays unclaimed under single-boolean probe");
        assert.deepEqual(cap.hdr_details.dolby_vision_profiles, [], "Samsung TVs do not support Dolby Vision");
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
