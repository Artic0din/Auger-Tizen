// A title page's supporting row that owns its read beside the page: the box set and the
// collections rows (silo-apple ItemDetailViewModel.refreshBoxSet and refreshItemCollections).

import { ApiError } from "../api/errors.ts";
import type { RequestSpec } from "../api/http.ts";
import type { CatalogSearchCapabilities } from "../contracts/v2/discovery.ts";
import type { NativeSession } from "../session/session.ts";

/**
 * The search capabilities title pages read once per session. Search seeds them with its newer
 * read, so a read already out neither replaces that answer nor hands its own to its callers.
 * Undefined means the read failed, and the next call reads again.
 */
export function titlePageCapabilities(read: () => Promise<CatalogSearchCapabilities>): {
    readonly supports: (feature: "boxSets" | "itemCollections") => Promise<boolean | undefined>;
    readonly seed: (capability: CatalogSearchCapabilities) => void;
} {
    let answer: Promise<CatalogSearchCapabilities | undefined> | undefined;
    const features = (): Promise<CatalogSearchCapabilities | undefined> => {
        if (answer !== undefined) return answer;
        const pending: Promise<CatalogSearchCapabilities | undefined> = read().then(capability => {
            if (answer !== pending) return answer;
            answer = Promise.resolve(capability);
            return capability;
        }, () => {
            if (answer !== pending) return answer;
            answer = undefined;
            return undefined;
        });
        answer = pending;
        return pending;
    };
    return {
        supports: feature => features().then(capability => capability === undefined ? undefined : capability[feature] === true),
        seed: capability => { answer = Promise.resolve(capability); },
    };
}

/** A failed reread or capability read keeps the row; a 404 or the capability turning off removes it. */
export class TitleRowRead<T> {
    value: T | undefined;
    private readonly session: NativeSession;
    private readonly request: () => RequestSpec<T | undefined>;
    private readonly supported: () => Promise<boolean | undefined>;
    private readonly changed: () => void;
    private controller: AbortController | undefined;
    private generation = 0;

    constructor(session: NativeSession, request: () => RequestSpec<T | undefined>, supported: () => Promise<boolean | undefined>, changed: () => void) {
        this.session = session;
        this.request = request;
        this.supported = supported;
        this.changed = changed;
    }

    restore(previous: TitleRowRead<T> | undefined): void {
        this.value = previous?.value;
    }

    start(): void {
        // A second start while this read is out would abort it and send another.
        if (this.controller !== undefined) return;
        const controller = new AbortController();
        this.controller = controller;
        const generation = ++this.generation;
        void this.load(controller, generation);
    }

    stop(): void {
        this.generation += 1;
        this.controller?.abort();
        this.controller = undefined;
    }

    private async load(controller: AbortController, generation: number): Promise<void> {
        const current = (): boolean => !controller.signal.aborted && generation === this.generation;
        try {
            const yes = await this.supported();
            if (!current()) return;
            if (yes !== true) {
                if (yes === false && this.value !== undefined) {
                    this.value = undefined;
                    this.changed();
                }
                return;
            }
            const fresh = await this.session.call({ ...this.request(), profileScoped: true, signal: controller.signal });
            if (!current()) return;
            this.value = fresh;
            this.changed();
        } catch (error) {
            if (!current()) return;
            if (error instanceof ApiError && error.status === 404) {
                this.value = undefined;
                this.changed();
            }
        } finally {
            // Only this read may release itself. A later start, including a watched refresh, can then proceed.
            if (this.controller === controller) this.controller = undefined;
        }
    }
}
