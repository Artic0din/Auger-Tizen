// Chromium 63 cannot read `\p{L}`: one such regex stops the whole script. Writes each as the plain ranges it stands for.
import { readFileSync, writeFileSync } from "node:fs";
import { parse, type Node } from "acorn";
import rewritePattern from "regexpu-core";

const PROPERTY_ESCAPE = /\\[pP]\{/;

function nodesOf(value: unknown): Node[] {
    if (Array.isArray(value)) return value.flatMap(nodesOf);
    return typeof value === "object" && value !== null && "type" in value ? [value as Node] : [];
}

function literal(node: Node | undefined): unknown {
    return node?.type === "Literal" && "value" in node ? node.value : undefined;
}

function rewrite(pattern: string, flags: string): { readonly pattern: string; readonly flags: string } {
    return {
        pattern: rewritePattern(pattern, flags, { unicodeFlag: "transform", unicodePropertyEscapes: "transform" }),
        flags: flags.replace("u", ""),
    };
}

export function lowerRegexSource(source: string): { readonly code: string; readonly count: number } {
    const edits: { readonly start: number; readonly end: number; readonly text: string }[] = [];
    const pending: Node[] = [parse(source, { ecmaVersion: 2022, sourceType: "script" })];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
        if (node.type === "Literal" && "regex" in node) {
            const regex = node.regex as { readonly pattern: string; readonly flags: string };
            if (PROPERTY_ESCAPE.test(regex.pattern)) {
                const lowered = rewrite(regex.pattern, regex.flags);
                edits.push({ start: node.start, end: node.end, text: `/${lowered.pattern}/${lowered.flags}` });
            }
            continue;
        }
        if ((node.type === "NewExpression" || node.type === "CallExpression") && "callee" in node && "arguments" in node) {
            const callee = node.callee as Node & { readonly name?: string }, [first, second] = node.arguments as Node[];
            if (callee.name === "RegExp" && first !== undefined && PROPERTY_ESCAPE.test(source.slice(first.start, first.end).replaceAll("\\\\", "\\"))) {
                const pattern = literal(first), flags = second === undefined ? "" : literal(second);
                if (typeof pattern !== "string" || typeof flags !== "string") {
                    throw new Error(`A regex property escape is built at run time and cannot be lowered: ${source.slice(node.start, node.start + 80)}`);
                }
                const lowered = rewrite(pattern, flags);
                edits.push({ start: first.start, end: (second ?? first).end, text: `${JSON.stringify(lowered.pattern)}, ${JSON.stringify(lowered.flags)}` });
                continue;
            }
        }
        for (const value of Object.values(node)) pending.push(...nodesOf(value));
    }
    let code = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) code = code.slice(0, edit.start) + edit.text + code.slice(edit.end);
    return { code, count: edits.length };
}

/** Rewrites `file` in place and returns how many regexes changed. */
export function lowerRegex(file: string): number {
    const { code, count } = lowerRegexSource(readFileSync(file, "utf8"));
    if (count > 0) writeFileSync(file, code);
    return count;
}
