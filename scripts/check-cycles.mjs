// Fail the build when a new runtime import cycle enters src/ (including new edges
// inside legacy cyclic components), and ratchet down the baseline as edges are removed.
import { isAbsolute, relative, resolve, sep } from "node:path";

/**
 * Existing directed import edges inside strongly connected components in src/ as of v0.32.1.
 * New cycle edges must never be added here; remove entries as legacy cycles are broken.
 */
export const BASELINE_CYCLE_EDGES = [
    "src/player/watchPartyCatchup.ts -> src/player/watchPartySync.ts",
    "src/player/watchPartySync.ts -> src/player/watchPartyCatchup.ts",
    "src/ui/browseRoutes.ts -> src/ui/libraryDiscoveryViews.ts",
    "src/ui/browseRoutes.ts -> src/ui/personalLists.ts",
    "src/ui/browseRoutes.ts -> src/ui/recommendationsView.ts",
    "src/ui/browseRoutes.ts -> src/ui/watchParty.ts",
    "src/ui/libraryDiscoveryViews.ts -> src/ui/browseRoutes.ts",
    "src/ui/personalLists.ts -> src/ui/browseRoutes.ts",
    "src/ui/recommendationsView.ts -> src/ui/browseRoutes.ts",
    "src/ui/watchParty.ts -> src/ui/watchPartyHub.ts",
    "src/ui/watchParty.ts -> src/ui/watchPartyLobby.ts",
    "src/ui/watchParty.ts -> src/ui/watchPartyPicker.ts",
    "src/ui/watchPartyApi.ts -> src/ui/browseRoutes.ts",
    "src/ui/watchPartyHub.ts -> src/ui/browseRoutes.ts",
    "src/ui/watchPartyHub.ts -> src/ui/watchPartyApi.ts",
    "src/ui/watchPartyLobby.ts -> src/ui/watchPartyHub.ts",
    "src/ui/watchPartyPicker.ts -> src/ui/browseRoutes.ts",
    "src/ui/watchPartyPicker.ts -> src/ui/watchPartyHub.ts",
];

const asciiOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function normalizeSrcPath(file, options) {
    if (typeof file !== "string") return undefined;
    if (options?.srcDir && options?.rootDir) {
        const abs = resolve(options.rootDir, file);
        const rel = relative(options.srcDir, abs);
        if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return undefined;
        return `src/${rel.split(sep).join("/")}`;
    }
    return file.startsWith("src/") ? file : undefined;
}

/**
 * Return every directed `from -> to` runtime import edge in `src/` that participates in
 * a strongly connected component (size > 1, or a self-loop), sorted deterministically.
 */
export function findCycleEdges(metafile, options) {
    if (!metafile || typeof metafile !== "object" || !metafile.inputs || typeof metafile.inputs !== "object") {
        throw new Error("Missing esbuild metafile inputs; enable metafile: true to check import cycles.");
    }
    const inputs = metafile.inputs;
    const adj = new Map();
    for (const [file, info] of Object.entries(inputs)) {
        const from = normalizeSrcPath(file, options);
        if (from === undefined) continue;
        const targets = [
            ...new Set(
                (info.imports ?? [])
                    .map((entry) => normalizeSrcPath(entry.path, options))
                    .filter((target) => target !== undefined),
            ),
        ].sort(asciiOrder);
        adj.set(from, targets);
    }

    let nextIndex = 0;
    const index = new Map();
    const lowlink = new Map();
    const onStack = new Set();
    const stack = [];
    const sccs = [];

    function visit(node) {
        index.set(node, nextIndex);
        lowlink.set(node, nextIndex);
        nextIndex += 1;
        stack.push(node);
        onStack.add(node);

        for (const next of adj.get(node) ?? []) {
            if (!adj.has(next)) continue;
            if (!index.has(next)) {
                visit(next);
                lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(next)));
            } else if (onStack.has(next)) {
                lowlink.set(node, Math.min(lowlink.get(node), index.get(next)));
            }
        }

        if (lowlink.get(node) === index.get(node)) {
            const component = [];
            while (true) {
                const member = stack.pop();
                onStack.delete(member);
                component.push(member);
                if (member === node) break;
            }
            const hasSelfLoop = component.length === 1 && (adj.get(node) ?? []).includes(node);
            if (component.length > 1 || hasSelfLoop) {
                sccs.push(new Set(component));
            }
        }
    }

    for (const node of [...adj.keys()].sort(asciiOrder)) {
        if (!index.has(node)) visit(node);
    }

    const edges = [];
    for (const component of sccs) {
        for (const from of component) {
            for (const to of adj.get(from) ?? []) {
                if (component.has(to)) {
                    edges.push(`${from} -> ${to}`);
                }
            }
        }
    }
    return edges.sort(asciiOrder);
}

/**
 * Verify `src/` has no cyclic runtime import edges outside `baseline`, and fail if a
 * baselined edge has been eliminated so the allowlist ratchets down.
 */
export function checkCycles(metafile, baseline = BASELINE_CYCLE_EDGES, options) {
    const actual = findCycleEdges(metafile, options);
    const actualSet = new Set(actual);
    const baselineSet = new Set(baseline);

    const added = actual.filter((edge) => !baselineSet.has(edge));
    const removed = baseline.filter((edge) => !actualSet.has(edge));

    if (added.length > 0) {
        const list = added.map((edge) => `  - ${edge}`).join("\n");
        throw new Error(`New runtime import cycle edge(s) in src/:\n${list}`);
    }
    if (removed.length > 0) {
        const list = removed.map((edge) => `  - ${edge}`).join("\n");
        throw new Error(`Resolved runtime cycle edge(s) still in BASELINE_CYCLE_EDGES (remove them):\n${list}`);
    }
}
