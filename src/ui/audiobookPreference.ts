type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

/** Master gate for audiobook UI surfaces; underlying modules stay intact for opt-in re-enablement. */
export const AUDIOBOOKS_ENABLED = false;

/**
 * `nav.show_audiobooks`: a client_local setting, off until chosen, kept per server and profile on this device
 * and never sent to the server (silo-apple AppNavPreferences). Blocked storage leaves the choice for this run.
 */
export class ShowAudiobooks {
    private readonly storage: Storage | undefined;
    private readonly key: string;
    private readonly enabled: boolean;
    private choice: boolean | undefined;

    constructor(storage: Storage | undefined, key: string, enabled = AUDIOBOOKS_ENABLED) {
        this.storage = storage;
        this.key = key;
        this.enabled = enabled;
    }

    get supported(): boolean {
        return this.enabled;
    }

    get value(): boolean {
        if (!this.enabled) return false;
        if (this.choice !== undefined) return this.choice;
        try { return this.storage?.getItem(this.key) === "true"; } catch { return false; }
    }

    set(value: boolean): void {
        if (!this.enabled) return;
        this.choice = value;
        try { this.storage?.setItem(this.key, String(value)); } catch { /* The choice holds for this run. */ }
    }
}
