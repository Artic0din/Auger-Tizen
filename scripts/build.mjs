// Stage the Tizen web app in dist/wgt: static files from app/ plus one
// classic-script bundle of src/main.ts for Tizen 5.0's Chromium 63 engine.
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
import { cpSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeCatalogFiles } from "./catalog-files.ts";
import { checkCycles } from "./check-cycles.mjs";
import { lowerRegex } from "./lower-regex.ts";
import { lowerCss } from "./lower-css.ts";

const DEFAULT_VERSION = "0.0.1";
const WIDGET_VERSION = /(<widget\b[^>]*\bversion=")([^"]+)(")/;
const EXACT_TAG = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function headReleaseVersion(cwd) {
    try {
        const tags = execFileSync("git", ["tag", "--points-at", "HEAD", "--list", "v*"], {
            cwd,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
        }).split(/\s+/);
        let best;
        for (const tag of tags) {
            const match = EXACT_TAG.exec(tag);
            if (!match) continue;
            const parts = [Number(match[1]), Number(match[2]), Number(match[3])];
            if (parts[0] > 255 || parts[1] > 255 || parts[2] > 65535) continue;
            if (
                !best ||
                parts[0] > best[0] ||
                (parts[0] === best[0] && (parts[1] > best[1] || (parts[1] === best[1] && parts[2] > best[2])))
            ) {
                best = parts;
            }
        }
        return best ? best.join(".") : undefined;
    } catch {
        return undefined;
    }
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const stageDir = join(root, "dist", "wgt");
const config = readFileSync(join(root, "app", "config.xml"), "utf8");
const configVersion = WIDGET_VERSION.exec(config)?.[2];
if (configVersion === undefined) {
    throw new Error("The Tizen package version is missing");
}
const version = configVersion === DEFAULT_VERSION ? (headReleaseVersion(root) ?? configVersion) : configVersion;

rmSync(stageDir, { recursive: true, force: true });
cpSync(join(root, "app"), stageDir, { recursive: true });
if (version !== configVersion) {
    writeFileSync(join(stageDir, "config.xml"), config.replace(WIDGET_VERSION, `$1${version}$3`));
}

const result = await build({
    absWorkingDir: root,
    entryPoints: [join(root, "src", "main.ts")],
    outfile: join(stageDir, "js", "main.js"),
    bundle: true,
    format: "iife",
    target: "chrome63",
    // app/fonts is copied beside js/; the stylesheet's relative URL must stay as written.
    external: ["../fonts/*"],
    define: { APP_VERSION: JSON.stringify(version) },
    metafile: true,
    logLevel: "info"
});

console.log(`Rewrote ${lowerRegex(join(stageDir, "js", "main.js"))} regular expressions for Chromium 63`);

console.log(lowerCss(join(stageDir, "js", "main.css"), join(stageDir, "tizen5-dom.js")).join("\n"));

checkCycles(result.metafile, undefined, { rootDir: root, srcDir: realpathSync(join(root, "src")) });

// English is in main.js; every other language is its own file, loaded when it is the language shown.
writeCatalogFiles(join(stageDir, "catalog"));
