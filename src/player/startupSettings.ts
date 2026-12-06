import type { Clock } from "../api/clock.ts";
import type { BufferingQualityMode } from "./bufferingQuality.ts";
import type { PlayerSettingsFlusher } from "./playerSettingsFlusher.ts";

/** What a playback start reads from the settings API before it asks for a plan: Apple's `PlayerSettings.refreshFromServer`. */
export interface StartupSettings {
    readonly batchedSettings: boolean;
    readonly promptSupported: boolean;
    readonly promptSeconds: number;
    readonly introMode: "never" | "ask" | "always";
    readonly skipCredits: boolean;
    readonly bufferingMode: BufferingQualityMode;
    readonly autoNextSupported: boolean;
    /** The server's answer; undefined when it was not read. */
    readonly autoNext: boolean | undefined;
    readonly hdrEnabled: boolean;
    readonly seekIntervals: { readonly backward: number; readonly forward: number };
    readonly qualityPreference: string;
    readonly bandwidthCapKbps: number | undefined;
}

/** `PlayerSettings.startupRefreshFreshnessWindow` (silo-apple e7a40904): a repeat Play within 5 minutes reuses the last full read. */
export const STARTUP_SETTINGS_FRESH_MS = 300_000;

/**
 * `PlayerSettings.refreshFromServerIfStale` (silo-apple e7a40904): the last startup read whose every request answered, for one scope.
 * A read that starts retires it until it completes, only the newest read may store, and any player setting this TV queues, writes or
 * commits retires it, so a Play never reuses values a local change has outdated.
 */
export class StartupSettingsCache {
    private readonly clock: Clock;
    private readonly scope: () => string;
    private readonly flusher: PlayerSettingsFlusher;
    private readonly stops: readonly (() => void)[];
    private entry: { readonly scope: string; readonly at: number; readonly settings: StartupSettings } | undefined;
    private generation = 0;

    constructor(clock: Clock, scope: () => string, flusher: PlayerSettingsFlusher) {
        this.clock = clock;
        this.scope = scope;
        this.flusher = flusher;
        this.stops = [flusher.subscribe(() => this.clear()), flusher.onCommit(() => this.clear())];
    }

    /** The cached read when it belongs to the active scope, is younger than the window, and no local write is owed. */
    fresh(): StartupSettings | undefined {
        const entry = this.entry;
        if (entry === undefined || entry.scope !== this.scope() || this.flusher.hasPendingWrites) return undefined;
        // A clock that moved back cannot vouch for the read's age.
        const age = this.clock.now() - entry.at;
        return age >= 0 && age < STARTUP_SETTINGS_FRESH_MS ? entry.settings : undefined;
    }

    /** A full read starts: the stamp is retired until it completes. Returns the token `store` needs. */
    begin(): { readonly generation: number; readonly scope: string } {
        this.entry = undefined;
        return { generation: ++this.generation, scope: this.scope() };
    }

    /** Keeps a read every request of which answered, unless a newer read began or the scope changed meanwhile. */
    store(token: { readonly generation: number; readonly scope: string }, settings: StartupSettings): void {
        if (token.generation !== this.generation || token.scope === "" || token.scope !== this.scope() || this.flusher.hasPendingWrites) return;
        this.entry = { scope: token.scope, at: this.clock.now(), settings };
    }

    clear(): void {
        this.generation++;
        this.entry = undefined;
    }

    destroy(): void {
        for (const stop of this.stops) stop();
        this.entry = undefined;
    }
}
