// Fail the build when a new runtime import cycle enters src/, and ratchet down
// the existing baseline as legacy cycles are removed.

/**
 * Existing strongly connected components (size > 1) in src/ as of v0.32.0.
 * New cycles must never be added here; remove entries once a cycle is broken.
 */
export const BASELINE_CYCLE_GROUPS = [
    [
        "src/player/watchPartyCatchup.ts",
        "src/player/watchPartySync.ts",
    ],
    [
        "src/ui/browseRoutes.ts",
        "src/ui/libraryDiscoveryViews.ts",
        "src/ui/personalLists.ts",
        "src/ui/recommendationsView.ts",
        "src/ui/watchParty.ts",
        "src/ui/watchPartyApi.ts",
        "src/ui/watchPartyHub.ts",
        "src/ui/watchPartyLobby.ts",
        "src/ui/watchPartyPicker.ts",
    ],
];

/**
 * Return every strongly connected component in `src/` with size > 1 (plus any self-loop),
 * sorted deterministically by file path.
 */
export function findCycleGroups(metafile) {
    if (!metafile || typeof metafile !== "object" || !metafile.inputs || typeof metafile.inputs !== "object") {
        throw new Error("Missing esbuild metafile inputs; enable metafile: true to check import cycles.");
    }
    const inputs = metafile.inputs;
    const adj = new Map();
    for (const [file, info] of Object.entries(inputs)) {
        if (!file.startsWith("src/")) continue;
        const targets = (info.imports ?? [])
            .map((entry) => entry.path)
            .filter((target) => typeof target === "string" && target.startsWith("src/"));
        adj.set(file, targets);
    }

    let nextIndex = 0;
    const index = new Map();
    const lowlink = new Map();
    const onStack = new Set();
    const stack = [];
    const groups = [];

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
                groups.push(component.sort());
            }
        }
    }

    for (const node of [...adj.keys()].sort()) {
        if (!index.has(node)) visit(node);
    }
    return groups.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Verify `src/` has no runtime import cycles outside `baseline`, and fail if a
 * baselined cycle group has been eliminated or shrunk so the allowlist ratchets down.
 */
export function checkCycles(metafile, baseline = BASELINE_CYCLE_GROUPS) {
    const actual = findCycleGroups(metafile);
    const keyOf = (group) => [...group].sort().join(" <-> ");
    const actualKeys = new Set(actual.map(keyOf));
    const baselineKeys = new Set(baseline.map(keyOf));
    const baselineSets = baseline.map((group) => new Set(group));

    const added = actual.filter((group) => !baselineKeys.has(keyOf(group)));
    const removed = baseline.filter((group) => !actualKeys.has(keyOf(group)));

    const isSubsetOfBaseline = (group) => baselineSets.some((base) => group.every((file) => base.has(file)));
    const genuinelyNew = added.filter((group) => !isSubsetOfBaseline(group));
    const shrunk = added.filter((group) => isSubsetOfBaseline(group));

    if (genuinelyNew.length > 0) {
        const list = genuinelyNew.map((group) => `  - ${group.join(" <-> ")}`).join("\n");
        throw new Error(`New runtime import cycle(s) in src/:\n${list}`);
    }
    if (removed.length > 0 || shrunk.length > 0) {
        const parts = [];
        if (removed.length > 0) {
            parts.push(`Resolved or shrunk baseline group(s):\n${removed.map((group) => `  - ${group.join(" <-> ")}`).join("\n")}`);
        }
        if (shrunk.length > 0) {
            parts.push(`Remaining subset(s):\n${shrunk.map((group) => `  - ${group.join(" <-> ")}`).join("\n")}`);
        }
        throw new Error(`Update BASELINE_CYCLE_GROUPS in scripts/check-cycles.mjs:\n${parts.join("\n")}`);
    }
}
