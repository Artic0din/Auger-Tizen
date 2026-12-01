// A title page's supporting row that owns its read beside the page: the box set and the
// collections rows (silo-apple ItemDetailViewModel.refreshBoxSet and refreshItemCollections).

import { ApiError } from "../api/errors.ts";
import type { RequestSpec } from "../api/http.ts";
import type { NativeSession } from "../session/session.ts";

/** A failed reread keeps the row; the server answering 404 removes it. */
export class TitleRowRead<T> {
    value: T | undefined;
    private readonly session: NativeSession;
    private readonly request: () => RequestSpec<T | undefined>;
    private readonly supported: () => Promise<boolean>;
    private readonly changed: () => void;
    private controller: AbortController | undefined;
    private generation = 0;

    constructor(session: NativeSession, request: () => RequestSpec<T | undefined>, supported: () => Promise<boolean>, changed: () => void) {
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
            if (!yes) return;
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
