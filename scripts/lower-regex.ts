// Chromium 63 has no \p{...} escapes. Rewrite each regular expression that uses one into plain character ranges.
import { readFileSync, writeFileSync } from "node:fs";
import { parse, type Node } from "acorn";
import rewritePattern from "regexpu-core";

const UNSUPPORTED = /\\[pP]\{/;

export function lowerRegex(file: string): number {
    const source = readFileSync(file, "utf8");
    const edits: { start: number; end: number; text: string }[] = [];
    const lower = (pattern: string, flags: string): [string, string] => [
        rewritePattern(pattern, flags, { unicodeFlag: "transform", unicodePropertyEscapes: "transform" }),
        flags.replace("u", ""),
    ];
    type Walked = Node & { regex?: { pattern: string; flags: string }; callee?: { name?: string }; arguments?: { value?: string }[] };
    const visit = (node: Walked): void => {
        if (!node || typeof node.type !== "string") return;
        if (node.type === "Literal" && node.regex && UNSUPPORTED.test(node.regex.pattern)) {
            const [pattern, flags] = lower(node.regex.pattern, node.regex.flags);
            edits.push({ start: node.start, end: node.end, text: `/${pattern}/${flags}` });
        } else if (node.type === "NewExpression" && node.callee?.name === "RegExp" && UNSUPPORTED.test(node.arguments?.[0]?.value ?? "")) {
            const [pattern, flags] = lower(node.arguments![0]!.value!, node.arguments![1]?.value ?? "");
            edits.push({ start: node.start, end: node.end, text: `new RegExp(${JSON.stringify(pattern)}, ${JSON.stringify(flags)})` });
        }
        for (const value of Object.values(node)) {
            if (Array.isArray(value)) value.forEach(visit);
            else visit(value);
        }
    };
    visit(parse(source, { ecmaVersion: 2022, sourceType: "script" }) as Walked);
    let output = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) output = output.slice(0, edit.start) + edit.text + output.slice(edit.end);
    writeFileSync(file, output);
    return edits.length;
}
