import assert from "node:assert/strict";
import test from "node:test";
import { checkCycles, findCycleEdges } from "./check-cycles.mjs";

function metafileOf(edges) {
    const inputs = {};
    for (const [file, targets] of Object.entries(edges)) {
        inputs[file] = { imports: targets.map((path) => ({ path })) };
    }
    return { inputs };
}

test("acyclic src graph passes with an empty baseline", () => {
    const metafile = metafileOf({
        "src/main.ts": ["src/a.ts"],
        "src/a.ts": ["src/b.ts"],
        "src/b.ts": [],
    });
    assert.deepEqual(findCycleEdges(metafile), []);
    assert.doesNotThrow(() => checkCycles(metafile, []));
});

test("detects a new multi-file cycle and names its edges", () => {
    const metafile = metafileOf({
        "src/ui/episodeLabel.ts": ["src/ui/episodeCaption.ts"],
        "src/ui/episodeCaption.ts": ["src/ui/cardPresentation.ts"],
        "src/ui/cardPresentation.ts": ["src/ui/episodeLabel.ts"],
    });
    assert.deepEqual(findCycleEdges(metafile), [
        "src/ui/cardPresentation.ts -> src/ui/episodeLabel.ts",
        "src/ui/episodeCaption.ts -> src/ui/cardPresentation.ts",
        "src/ui/episodeLabel.ts -> src/ui/episodeCaption.ts",
    ]);
    assert.throws(
        () => checkCycles(metafile, []),
        /New runtime import cycle edge\(s\) in src\/:[\s\S]*src\/ui\/episodeLabel\.ts -> src\/ui\/episodeCaption\.ts/,
    );
});

test("detects a new cycle edge added inside an unchanged baseline component", () => {
    const baseline = [
        "src/a.ts -> src/b.ts",
        "src/a.ts -> src/c.ts",
        "src/b.ts -> src/a.ts",
        "src/c.ts -> src/a.ts",
    ];
    const unchanged = metafileOf({
        "src/a.ts": ["src/b.ts", "src/c.ts"],
        "src/b.ts": ["src/a.ts"],
        "src/c.ts": ["src/a.ts"],
    });
    assert.doesNotThrow(() => checkCycles(unchanged, baseline));

    const extraInternalCycle = metafileOf({
        "src/a.ts": ["src/b.ts", "src/c.ts"],
        "src/b.ts": ["src/a.ts", "src/c.ts"],
        "src/c.ts": ["src/a.ts"],
    });
    assert.throws(
        () => checkCycles(extraInternalCycle, baseline),
        /New runtime import cycle edge\(s\) in src\/:[\s\S]*src\/b\.ts -> src\/c\.ts/,
    );
});

test("detects a direct self-loop", () => {
    const metafile = metafileOf({
        "src/self.ts": ["src/self.ts"],
    });
    assert.deepEqual(findCycleEdges(metafile), ["src/self.ts -> src/self.ts"]);
    assert.throws(() => checkCycles(metafile, []), /src\/self\.ts -> src\/self\.ts/);
});

test("fails when a baselined cycle edge is resolved so the baseline ratchets down", () => {
    const baseline = [
        "src/a.ts -> src/b.ts",
        "src/a.ts -> src/c.ts",
        "src/b.ts -> src/a.ts",
        "src/c.ts -> src/a.ts",
    ];
    const shrunk = metafileOf({
        "src/a.ts": ["src/b.ts", "src/c.ts"],
        "src/b.ts": ["src/a.ts"],
        "src/c.ts": [],
    });
    assert.throws(() => checkCycles(shrunk, baseline), /Resolved runtime cycle edge\(s\)/);
});

test("fails closed when esbuild metafile inputs are missing", () => {
    assert.throws(() => checkCycles(undefined, []), /Missing esbuild metafile inputs/);
    assert.throws(() => checkCycles({}, []), /Missing esbuild metafile inputs/);
});

test("ignores non-src inputs such as node_modules", () => {
    const metafile = metafileOf({
        "node_modules/pkg/a.js": ["node_modules/pkg/b.js"],
        "node_modules/pkg/b.js": ["node_modules/pkg/a.js"],
        "src/main.ts": ["node_modules/pkg/a.js"],
    });
    assert.deepEqual(findCycleEdges(metafile), []);
    assert.doesNotThrow(() => checkCycles(metafile, []));
});
