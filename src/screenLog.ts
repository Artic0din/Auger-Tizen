/**
 * The on-screen diagnostic log, switched in Settings, Diagnostics. A TV shows no console, so a photo of this box
 * is how a fault is reported. Off (the default) records and draws nothing. Nothing here is ever sent anywhere.
 */
import type { AVPlay } from "./player/avplay.ts";
import type { PublicStorage } from "./session/deviceIdentity.ts";

const STORAGE_KEY = "sauger.screenLog";
const MAX_LINES = 30;
const BOX_STYLE = "position:fixed;top:0;left:0;margin:0;padding:10px 14px;max-width:900px;z-index:2147483647;"
    + "background:rgba(0,0,0,.82);color:#7CFC00;font:16px/21px monospace;white-space:pre-wrap;word-break:break-all;pointer-events:none";

type Draw = (text: string | undefined) => void;
type Method = (...args: unknown[]) => unknown;

function pageBox(): Draw {
    let box: HTMLElement | undefined;
    return text => {
        if (typeof document === "undefined") return;
        if (text === undefined) {
            box?.remove();
            box = undefined;
            return;
        }
        if (box === undefined) {
            box = document.createElement("pre");
            box.style.cssText = BOX_STYLE;
            box.setAttribute("aria-hidden", "true");
        }
        box.textContent = text;
        // Appended again each time so it stays above overlays added since.
        document.documentElement.appendChild(box);
    };
}

/** A query string can carry a sign-in token, so none is ever shown. */
function redact(text: string): string {
    return text.replace(/\?[^\s"')]+/g, "?…");
}

/** The path alone, with long ids and any token-like segment shortened. */
function shortPath(url: string): string {
    const path = (url.split("?")[0] ?? "").replace(/^[a-z]+:\/\/[^/]+/i, "");
    return path.split("/").map(part => part.length > 20 ? `${part.slice(0, 6)}…` : part).join("/");
}

function record(value: unknown): Record<string, unknown> {
    return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function find(value: unknown, key: string): unknown {
    const object = record(value);
    if (object[key] !== undefined) return object[key];
    for (const child of Object.values(object)) {
        const found = find(child, key);
        if (found !== undefined) return found;
    }
    return undefined;
}

function parse(text: unknown): unknown {
    if (typeof text !== "string") return {};
    try { return JSON.parse(text); } catch { return {}; }
}

function why(error: unknown): string {
    if (typeof error === "string") return error;
    const { name, message } = record(error);
    return `${String(name ?? "")} ${String(message ?? "")}`.trim() || "unknown";
}

export class ScreenLog {
    private lines: string[] = [];
    private on = false;
    private storage: PublicStorage | undefined;
    private version = "";
    private readonly draw: Draw;

    constructor(draw: Draw = pageBox()) {
        this.draw = draw;
    }

    get enabled(): boolean {
        return this.on;
    }

    /** Reads the saved choice. Called once, before the app makes a request. */
    attach(storage: PublicStorage | undefined, version: string): void {
        this.storage = storage;
        this.version = version;
        try { this.on = storage?.getItem(STORAGE_KEY) === "1"; } catch { this.on = false; }
        if (this.on) this.write("app started");
    }

    setEnabled(on: boolean): void {
        this.on = on;
        try {
            if (on) this.storage?.setItem(STORAGE_KEY, "1");
            else this.storage?.removeItem(STORAGE_KEY);
        } catch {
            // Blocked storage: the choice lasts until the app closes.
        }
        this.lines = [];
        if (on) this.write("log switched on");
        else this.draw(undefined);
    }

    write(text: string): void {
        if (!this.on) return;
        const now = new Date();
        const time = [now.getMinutes(), now.getSeconds()].map(part => `0${part}`.slice(-2)).join(":");
        this.lines.push(`${time}  ${redact(text).slice(0, 220)}`);
        if (this.lines.length > MAX_LINES) this.lines.shift();
        this.draw(`LOG ${this.version}\n${this.lines.join("\n")}`);
    }

    /** Passes a request through, noting playback steps and anything that failed. The reply is not changed. */
    request(url: string, init: RequestInit | undefined, send: () => Promise<Response>): Promise<Response> {
        const result = send();
        if (!this.on) return result;
        const method = init?.method ?? "GET";
        const sent = record(parse(init?.body));
        const lookup = method === "GET" && /\/watch\/[^/?]+\?file_id=/.test(url);
        const start = method === "POST" && /\/playback\/start/.test(url);
        const replan = method === "POST" && /\/playback\/[^/]+\/replan/.test(url);
        const progress = method === "POST" && /\/playback\/[^/]+\/progress/.test(url);
        const stop = method === "DELETE" && /\/playback\/[^/?]+$/.test(url);
        const playback = lookup || start || replan || progress || stop || /\.m3u8(\?|$)/.test(url);
        const what = lookup ? "LOOKUP"
            : start ? `START at ${String(sent["start_position"])}s`
                : replan ? `RETRY because ${String(find(sent, "classification"))}`
                    : progress ? `SAVE progress ${String(sent["position"])}s`
                        : stop ? `SAVE stop ${String(sent["position"])}s`
                            : `${method} ${shortPath(url)}`;
        const body = (response: Response, use: (body: unknown) => void): void => {
            response.clone().json().then(use, () => this.write(`${what} -> ${response.status} (no readable reply)`));
        };
        return result.then(response => {
            if (lookup) {
                body(response, reply => {
                    const user = record(record(reply)["user_data"]);
                    this.write(`LOOKUP ${response.status}: saved=${String(user["position_seconds"])}s played=${String(user["played"])}`);
                });
            } else if (start || replan) {
                body(response, reply => {
                    const code = response.status >= 400 ? ` ${String(record(reply)["code"] ?? record(reply)["type"])}` : "";
                    const terminal = find(reply, "terminal");
                    this.write(`${what} -> ${response.status}: ${String(find(reply, "delivery"))} playerStart=${String(find(reply, "player_start_seconds"))}${code}${terminal ? ` terminal=${JSON.stringify(terminal).slice(0, 80)}` : ""}`);
                });
            } else if (playback || response.status >= 400) {
                this.write(`${what} -> ${response.status}`);
            }
            return response;
        }, (error: unknown) => {
            // Leaving a page cancels its reads, which is not a fault.
            if (playback || record(error)["name"] !== "AbortError") this.write(`${what} -> FAILED ${why(error)}`);
            throw error;
        });
    }

    /** Notes each call the app makes to the TV's player, and what the player answers. */
    watchPlayer(player: AVPlay): void {
        const clock = (): string => {
            try { return `${(player.getCurrentTime() / 1000).toFixed(1)}s (${player.getState()})`; } catch (error) { return `unreadable ${why(error)}`; }
        };
        const state = (): string => {
            try { return String(player.getState()); } catch { return "?"; }
        };
        const callbacks = (args: unknown[], first: number, label: string): void => {
            const ok = args[first] as Method | undefined;
            const failed = args[first + 1] as Method | undefined;
            args[first] = (...values: unknown[]) => { this.write(`${label} -> ok, clock ${clock()}`); return ok?.(...values); };
            args[first + 1] = (...values: unknown[]) => { this.write(`${label} -> ERROR ${why(values[0])}`); return failed?.(...values); };
        };
        for (const name of ["open", "prepareAsync", "seekTo", "play", "stop", "close", "setListener"]) {
            const real: unknown = Reflect.get(player, name);
            if (typeof real !== "function") continue;
            const watched = (...args: unknown[]): unknown => {
                if (!this.on) return Reflect.apply(real, player, args);
                if (name === "setListener") {
                    const listener = record(args[0]);
                    const onerror = listener["onerror"];
                    if (typeof onerror === "function") {
                        listener["onerror"] = (...values: unknown[]) => { this.write(`TV onerror ${why(values[0])}`); return Reflect.apply(onerror, listener, values); };
                    }
                    return Reflect.apply(real, player, args);
                }
                // Only the protocol of the address is shown: the rest can carry a sign-in token.
                const detail = name === "open" ? ` ${String(args[0]).split(":")[0]}` : name === "seekTo" ? ` ${Number(args[0]) / 1000}s` : "";
                const label = `TV ${name}${detail}`;
                this.write(`${label} (from ${state()})`);
                if (name === "prepareAsync") callbacks(args, 0, label);
                if (name === "seekTo") callbacks(args, 1, label);
                if (name === "play") setTimeout(() => this.write(`TV clock 5s after play: ${clock()}`), 5000);
                try {
                    return Reflect.apply(real, player, args);
                } catch (error) {
                    this.write(`${label} THREW ${why(error)}`);
                    throw error;
                }
            };
            Reflect.set(player, name, watched);
        }
    }

    /** Notes script errors and pictures that fail to load. `probe` asks the server again, to show what it answers. */
    watchPage(page: EventTarget, probe: (url: string) => Promise<Response>): void {
        if (typeof page.addEventListener !== "function") return;
        let asked = 0;
        page.addEventListener("error", event => {
            if (!this.on) return;
            const message: unknown = Reflect.get(event, "message");
            if (typeof message === "string" && message !== "") {
                this.write(`ERROR ${message}`);
                return;
            }
            const target = record(event.target);
            const url = target["src"];
            if (target["tagName"] !== "IMG" || typeof url !== "string" || url === "") return;
            const expiry = /[?&]exp=(\d+)/.exec(url)?.[1];
            this.write(`PICTURE failed${expiry === undefined ? "" : `: link expires ${new Date(Number(expiry) * 1000).toISOString()}, TV time ${new Date().toISOString()}`}`);
            // One question a minute is enough, however many pictures fail together.
            if (Date.now() - asked < 60000) return;
            asked = Date.now();
            probe(url).then(response => this.write(`PICTURE server answered ${response.status}`), (error: unknown) => this.write(`PICTURE could not be asked for: ${why(error)}`));
        }, true);
        page.addEventListener("unhandledrejection", event => this.write(`UNHANDLED ${why(Reflect.get(event, "reason"))}`));
    }
}

export const screenLog = new ScreenLog();
