// Tizen 5.0 (Chromium 63): rewrite the built stylesheet into what that engine understands, and write the
// small page script (tizen5-dom.js) for the two things CSS alone cannot express there: :has() and spacing bare text.
import { readFileSync, writeFileSync } from "node:fs";
import postcss, { type Declaration, type Root, type Rule } from "postcss";
import selectorParser from "postcss-selector-parser";

const inKeyframes = (rule: Rule): boolean => rule.parent?.type === "atrule" && /keyframes$/.test((rule.parent as postcss.AtRule).name);
const rules = (root: Root): Rule[] => { const all: Rule[] = []; root.walkRules((rule) => { if (!inKeyframes(rule)) all.push(rule); }); return all; };
const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

/** `:is(a, b)` and `:where(a, b)` become one selector per argument. */
export function expandIs(selector: string): string[] {
    const ast = selectorParser().astSync(selector);
    let pseudo: selectorParser.Pseudo | undefined;
    ast.walkPseudos((node) => { if (!pseudo && (node.value === ":is" || node.value === ":where")) pseudo = node; });
    if (!pseudo) return [selector];
    const whole = String(pseudo);
    const text = String(ast);
    const at = text.indexOf(whole);
    return pseudo.nodes.flatMap((argument) => {
        const value = String(argument).trim();
        let before = text.slice(0, at), after = text.slice(at + whole.length);
        if (/[\s>+~]/.test(value.replace(/\[[^\]]*\]|\([^)]*\)/g, ""))) {
            // A complex argument keeps its ancestors in front of the compound that held the pseudo-class.
            const compoundStart = before.search(/[^\s>+~]*$/);
            const parts = value.match(/^(.*[\s>+~])([^\s>+~]+)$/s);
            if (parts) return expandIs(before.slice(0, compoundStart) + parts[1] + parts[2] + before.slice(compoundStart) + after);
        }
        let merged = before + value + after;
        // A type selector must lead its compound.
        if (/^[a-z]/i.test(value) && /[^\s>+~(]$/.test(before)) merged = before.replace(/([^\s>+~]+)$/, value + "$1") + after;
        return expandIs(merged);
    });
}

/** `:not(a, b)` becomes `:not(a):not(b)`. */
function splitNot(selector: string): string {
    return selectorParser((ast) => {
        ast.walkPseudos((node) => {
            if (node.value !== ":not" || node.nodes.length < 2) return;
            for (const argument of node.nodes) {
                const single = selectorParser.pseudo({ value: ":not" });
                single.append(argument.clone() as selectorParser.Selector);
                node.parent!.insertBefore(node, single);
            }
            node.remove();
        });
    }).processSync(selector);
}

interface HasRule { readonly candidate: string; readonly inner: string; readonly name: string }

/** `X:has(Y)` becomes `X.tz-has-N`; the page script keeps that class up to date. */
function replaceHas(selector: string, found: Map<string, HasRule>): string {
    const ast = selectorParser().astSync(selector);
    ast.walkPseudos((node) => {
        if (node.value !== ":has") return;
        const parent = node.parent!;
        const index = parent.index(node);
        let start = index;
        while (start > 0 && parent.at(start - 1)!.type !== "combinator") start--;
        const candidate = parent.nodes.slice(start, index).filter((part) => part.type !== "pseudo").map(String).join("").trim() || "*";
        const inner = node.nodes.map((argument) => `:scope ${String(argument).trim()}`).join(", ");
        const key = `${candidate}|${inner}`;
        let rule = found.get(key);
        if (!rule) found.set(key, rule = { candidate, inner, name: `tz-has-${found.size}` });
        // Repeated once per part of the argument, to keep its weight in the cascade.
        const weight = Math.max(1, (String(node.nodes[0]).match(/\.|\[|:(?!:)/g) ?? []).length);
        for (let i = 0; i < weight; i++) parent.insertBefore(node, selectorParser.className({ value: rule.name }));
        node.remove();
    });
    return String(ast);
}

/** Logical properties. Margin, padding and border have direction-aware -webkit- names here; offsets need an RTL rule. */
function lowerLogical(root: Root): void {
    for (const rule of rules(root)) {
        const rtl: [string, string][] = [];
        rule.each((node) => {
            if (node.type !== "decl") return;
            const match = /^(margin|padding|border|inset)-(inline|block)(?:-(start|end))?$/.exec(node.prop);
            if (!match) return;
            const [, box, axis, side] = match as unknown as [string, string, "inline" | "block", "start" | "end" | undefined];
            const parts = postcss.list.space(node.value);
            const sides = side ? [[side, node.value] as const] : [["start", parts[0]!] as const, ["end", parts[1] ?? parts[0]!] as const];
            for (const [edge, value] of sides) {
                let prop: string;
                if (box === "inset") {
                    prop = axis === "block" ? (edge === "start" ? "top" : "bottom") : (edge === "start" ? "left" : "right");
                    if (axis === "inline") {
                        const mirrored = edge === "start" ? "right" : "left";
                        if (sides.length === 1) rtl.push([prop, "auto"]);
                        rtl.push([mirrored, value]);
                    }
                } else if (axis === "block") prop = `${box}-${edge === "start" ? "top" : "bottom"}`;
                else if (box === "border") prop = `-webkit-border-${edge}`;
                else prop = `-webkit-${box}-${edge}`;
                node.cloneBefore({ prop, value });
            }
            node.remove();
        });
        if (rtl.length > 0) {
            const mirrored = postcss.rule({ selectors: rule.selectors.map((s) => s.startsWith(":root") ? s.replace(":root", ':root[dir="rtl"]') : `:root[dir="rtl"] ${s}`) });
            for (const [prop, value] of rtl) mirrored.append({ prop, value });
            rule.after(mirrored);
        }
    }
}

const subject = (selector: string): string => squash(selector).split(/\s*[>+~]\s*|\s+(?![^([]*[\])])/).pop()!;
const classesOf = (compound: string): string[] => compound.replace(/:not\([^)]*\)|\[[^\]]*\]/g, "").match(/\.[\w-]+/g) ?? [];

// Elements that get their layout from a second class of their own, as the screens build them.
const ALSO: Record<string, string> = {
    ".settings-signout": ".browse-button", ".details-play": ".details-action", ".details-circle": ".details-action",
    ".catalog-grid": ".browse-grid", ".personal-grid": ".browse-grid", ".details-episode-error-empty": ".details-episode-error",
    ".watch-party-end": ".watch-party-sheet", ".rows-editor-failed": ".rows-editor-status",
    ".player-actions-primary": ".player-actions-row", ".player-actions-secondary": ".player-actions-row",
    ".player-skip-segment": ".player-button", ".player-alert-notice": ".player-alert",
    ".player-menu-columns-subtitles": ".player-menu-columns", ".player-chapter-row": ".player-choice",
    ".player-ai-row": ".player-choice", ".player-search-result-copy": ".player-choice-copy",
};

/** Values Chromium 63 rejects, replaced by the nearest thing it accepts. */
function lowerValues(root: Root): void {
    root.walkDecls((decl) => {
        // Every max(0px, …) in the stylesheets is a guard whose other side is positive at the default sizes.
        decl.value = decl.value.replace(/(?<![\w-])max\(0px,\s*/g, "calc(");
        decl.value = decl.value.replace(/(?<![\w-])clamp\((\d+)px,\s*[\d.]+cqw,\s*(\d+)px\)/g, (_, low, high) => `${(Number(low) + Number(high)) / 2}px`);
        if (decl.prop === "overflow-wrap" && decl.value === "anywhere") decl.cloneBefore({ prop: "word-break", value: "break-word" });
        if (decl.prop.startsWith("transition")) decl.value = decl.value.replace(/(^|,\s*)(translate|scale)(?=\s)/g, "$1transform");
        if (decl.prop === "scale") { decl.prop = "transform"; decl.value = `scale(${decl.value})`; }
        if (decl.prop === "translate") { decl.prop = "transform"; decl.value = `translate(${postcss.list.space(decl.value).join(", ")})`; }
    });
}

/** The classes, attributes and tag of a selector's subject, plus any second class it always carries. */
function partsOf(selector: string): Set<string> {
    const parts = new Set<string>(subject(selector).match(/[.#]?[\w-]+|\[[^\]]*\]/g) ?? []);
    for (const part of [...parts]) if (ALSO[part]) parts.add(ALSO[part]!);
    return parts;
}

/** The display and flex direction a selector ends up with, from every rule whose subject it includes. */
function layoutOf(all: Rule[], selector: string, property: string): string | undefined {
    const target = partsOf(selector);
    let best: { value: string; score: number } | undefined;
    for (const rule of all) {
        const decls = rule.nodes.filter((n): n is Declaration => n.type === "decl" && n.prop === property);
        if (decls.length === 0) continue;
        for (const other of rule.selectors) {
            const parts = subject(other).match(/[.#]?[\w-]+|\[[^\]]*\]/g) ?? [];
            if (parts.length === 0 || !parts.every((part) => target.has(part))) continue;
            // `.a > div` says nothing about `.b > div`: a bare tag only counts under the same parents.
            if (!/[.#\[]/.test(subject(other)) && !classesOf(squash(other)).every((name) => squash(selector).includes(name))) continue;
            const score = squash(other) === squash(selector) ? 1000 : parts.length;
            if (!best || score >= best.score) best = { value: decls[decls.length - 1]!.value, score };
        }
    }
    return best?.value;
}

/** Flex `gap` becomes a margin between visible children. Grid keeps its gap under the old `grid-` names. */
function lowerGaps(root: Root, report: string[]): string[] {
    const all = rules(root);
    // In a row, a child with a start margin of its own keeps it and takes no spacing on top. A rule written as
    // `parent child` only counts inside that parent.
    const own: { name: string; parent: string[] }[] = [];
    for (const rule of all) rule.walkDecls(/^(margin-left|-webkit-margin-start)$/, (decl) => {
        if (/^(-?0(px)?|auto)$/.test(decl.value)) return;
        for (const selector of rule.selectors) {
            const compounds = squash(selector).split(/\s*[>+~]\s*|\s+(?![^([]*[\])])/);
            const name = classesOf(compounds.pop()!).pop();
            if (name) own.push({ name, parent: classesOf(compounds.pop() ?? "") });
        }
    });
    const except = (container: string): string => {
        const parts = partsOf(container);
        const names = own.filter((o) => o.parent.every((part) => parts.has(part))).map((o) => o.name);
        return [...new Set(names)].sort().map((name) => `:not(${name})`).join("");
    };
    // An auto margin pushes a child to the far edge, so it has to outrank the spacing rules below.
    for (const rule of all) {
        const pushes: Declaration[] = [];
        rule.each((node) => {
            if (node.type !== "decl") return;
            const auto = /^(margin-left|-webkit-margin-start)$/.test(node.prop) && node.value === "auto";
            if (auto) pushes.push(node);
        });
        // Upstream's own `.player-transport .player-button { margin: 0 }` overrides this one's auto margin.
        if (pushes.length === 0 || rule.selector === ".player-tracks-button") continue;
        const strong = postcss.rule({ selectors: rule.selectors.map((s) => s.includes("::") ? s.replace("::", ":not(#tz)::") : `${s}:not(#tz)`) });
        for (const decl of pushes) strong.append({ prop: "-webkit-margin-start", value: "auto", important: true });
        rule.after(strong);
    }
    const flexSelectors = new Set<string>();
    for (const rule of all) {
        const found: Record<string, string> = {};
        rule.each((node) => {
            if (node.type !== "decl" || !/^(gap|row-gap|column-gap)$/.test(node.prop)) return;
            const parts = postcss.list.space(node.value);
            if (node.prop !== "column-gap") found.row = parts[0]!;
            if (node.prop !== "row-gap") found.column = node.prop === "gap" ? parts[1] ?? parts[0]! : parts[0]!;
            node.cloneBefore({ prop: `grid-${node.prop}` });
        });
        if (found.row === undefined && found.column === undefined) continue;
        const generated: Rule[] = [];
        let converted = 0;
        for (const selector of rule.selectors) {
            const display = layoutOf(all, selector, "display");
            if (display && /grid/.test(display)) continue;
            if (!display || !/flex/.test(display)) { report.push(`gap without a known flex or grid layout: ${squash(selector)}`); continue; }
            const flow = layoutOf(all, selector, "flex-direction") ?? "row";
            const vertical = flow.startsWith("column");
            const reverse = flow.endsWith("reverse");
            const wraps = /wrap/.test(layoutOf(all, selector, "flex-wrap") ?? "") && layoutOf(all, selector, "flex-wrap") !== "nowrap";
            flexSelectors.add(squash(selector));
            converted++;
            if (wraps) {
                const child = postcss.rule({ selector: `${selector} > *` });
                if (found.column) child.append({ prop: "-webkit-margin-end", value: found.column, important: true });
                if (found.row) child.append({ prop: "margin-bottom", value: found.row, important: true });
                generated.push(child);
                continue;
            }
            const value = vertical ? found.row : found.column;
            if (value === undefined) continue;
            const prop = vertical ? (reverse ? "margin-bottom" : "margin-top") : (reverse ? "-webkit-margin-end" : "-webkit-margin-start");
            const child = postcss.rule({ selector: `${selector} > :not([hidden]) ~ :not([hidden])${vertical ? "" : except(selector)}` });
            child.append({ prop, value, important: true });
            generated.push(child);
        }
        let after: Rule = rule;
        for (const child of generated) { after.after(child); after = child; }
        // The margins replace the gap, so a newer TV running this build does not get the space twice.
        if (converted === rule.selectors.length) rule.walkDecls(/^(grid-)?(gap|row-gap|column-gap)$/, (decl) => { decl.remove(); });
    }
    return [...flexSelectors];
}

const DOM_SCRIPT = (has: HasRule[], flex: string[]): string => `// Generated by scripts/lower-css.ts for Tizen 5.0.
(function () {
    var HAS = ${JSON.stringify(has.map((r) => [r.candidate, r.inner, r.name]))};
    var FLEX = ${JSON.stringify(flex.join(","))};
    function each(selector, run) {
        try { Array.prototype.forEach.call(document.querySelectorAll(selector), run); } catch (e) { console.error(selector, e); }
    }
    function update() {
        // Bare text beside an element cannot take a margin, so it is wrapped in an element of its own.
        each(FLEX, function (box) {
            if (!box.firstElementChild) return;
            for (var node = box.firstChild; node; node = node.nextSibling) {
                if (node.nodeType !== 3 || !node.nodeValue.trim()) continue;
                var wrap = document.createElement("tz-text");
                box.insertBefore(wrap, node);
                wrap.appendChild(node);
                node = wrap;
            }
        });
        // Square covers are sized by aspect-ratio, which arrived in Chromium 88.
        each(".browse-card-square .browse-art", function (art) {
            if (!art.style.height && art.offsetWidth) art.style.height = art.offsetWidth + "px";
        });
        HAS.forEach(function (rule) {
            each(rule[0], function (element) {
                var on = !!element.querySelector(rule[1]);
                if (on !== element.classList.contains(rule[2])) element.classList[on ? "add" : "remove"](rule[2]);
            });
        });
    }
    // Coalesced: an animating screen mutates every frame, and a TV cannot afford this pass that often.
    var pending = 0;
    function schedule() {
        if (!pending) pending = setTimeout(function () { pending = 0; update(); }, 50);
    }
    new MutationObserver(schedule).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", function () { setTimeout(update, 0); });
    update();
}());
`;

export function lowerCss(cssFile: string, scriptFile: string): string[] {
    const root = postcss.parse(readFileSync(cssFile, "utf8"));
    const has = new Map<string, HasRule>();
    for (const rule of rules(root)) {
        rule.selectors = rule.selectors.flatMap((s) => expandIs(s)).map((s) => splitNot(s)).map((s) => s.includes(":has(") ? replaceHas(s, has) : s);
    }
    lowerLogical(root);
    lowerValues(root);
    root.walkDecls((decl) => {
        if (/^mask(-|$)/.test(decl.prop)) decl.cloneBefore({ prop: `-webkit-${decl.prop}` });
        if (decl.prop.startsWith("transition")) decl.value = decl.value.replace(/margin-inline-(start|end)/g, "-webkit-margin-$1");
        if (decl.prop === "overflow" && decl.value === "clip") decl.cloneBefore({ value: "hidden" });
    });
    const report: string[] = [];
    const flex = lowerGaps(root, report);
    writeFileSync(cssFile, root.toString());
    writeFileSync(scriptFile, DOM_SCRIPT([...has.values()], flex));
    report.unshift(`CSS lowered: ${has.size} :has() conditions, ${flex.length} flex containers with spacing`);
    return report;
}
