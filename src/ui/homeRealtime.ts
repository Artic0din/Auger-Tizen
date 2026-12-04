// Live Home refresh over Silo's `/api/v2` events socket (`silo.events.v2`): mints single-use
// tickets under the active Profile Authority, subscribes to `user_state` and `catalog`, filters
// `user_state.changed` to the active Profile, debounces bursts, honors server close codes and
// Retry-After backoff, and falls back silently to pull-only REST when the socket is unavailable.

import { type Clock, sleep, systemClock } from "../api/clock.ts";
import { ApiError } from "../api/errors.ts";
import { eventsOperations } from "../api/eventsOperations.ts";
import {
    decodeEventsServerFrame,
    encodeEventsSubscribe,
    EVENTS_CLOSE_ACCESS_CHANGED,
    EVENTS_CLOSE_CREDENTIAL_INVALID,
    EVENTS_CLOSE_LIFETIME_ENDED,
    EVENTS_SOCKET_PROTOCOL,
    eventsSocketHandshake,
    type EventsSocketTicket,
    HOME_EVENTS_CHANNELS,
} from "../contracts/v2/events.ts";
import { type NativeSession, SessionError } from "../session/session.ts";
import { browserSocket, type RoomSocketFactory, type RoomWebSocket } from "./watchPartySocket.ts";

export type HomeRealtimeRefreshReason = "user_state" | "catalog" | "access_changed" | "catch_up";

export interface HomeRealtimeRefreshRequest {
    readonly reason: HomeRealtimeRefreshReason;
    readonly refreshLibraries: boolean;
    readonly invalidatedIds?: readonly string[];
    readonly signal: AbortSignal;
}

export type HomeRealtimeSession = Pick<
    NativeSession,
    "call" | "http" | "activeProfile" | "authorityGeneration" | "onAuthorityChange"
>;

export interface HomeRealtimeOptions {
    readonly session: HomeRealtimeSession;
    readonly refresh: (request: HomeRealtimeRefreshRequest) => Promise<void>;
    readonly onCatalogChanged?: (invalidatedIds: readonly string[]) => void;
    readonly onAccessChanged?: () => void;
    readonly clock?: Clock;
    readonly socket?: RoomSocketFactory;
    readonly debounceMs?: number;
    readonly isDeferred?: () => boolean;
}

interface PendingTrigger {
    readonly reason: HomeRealtimeRefreshReason;
    readonly refreshLibraries: boolean;
    readonly invalidatedIds?: readonly string[];
}

type SocketOutcome = "aborted" | "access_changed" | "credential_invalid" | "lifetime_ended" | "retryable";

const DEFAULT_DEBOUNCE_MS = 1000;
const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;
const MAX_RETRY_AFTER_MS = 60_000;
const MAX_HANDSHAKE_TIMEOUT_MS = 15_000;
/** Browsers reject close codes outside 1000 and 3000..4999 with InvalidAccessError. */
const NORMAL_CLOSURE = 1000;
const PERMANENT_TICKET_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 405, 501]);

const REASON_PRIORITY: Readonly<Record<HomeRealtimeRefreshReason, number>> = {
    catch_up: 0,
    user_state: 1,
    catalog: 2,
    access_changed: 3,
};

function mergeInvalidatedIds(
    current: readonly string[] | undefined,
    incoming: readonly string[] | undefined,
): readonly string[] | undefined {
    if (current === undefined || current.length === 0) return incoming;
    if (incoming === undefined || incoming.length === 0) return current;
    const merged = new Set<string>(current);
    for (const id of incoming) merged.add(id);
    return [...merged];
}

function mergeTriggers(current: PendingTrigger | undefined, incoming: PendingTrigger): PendingTrigger {
    if (current === undefined) return incoming;
    const reason = REASON_PRIORITY[incoming.reason] >= REASON_PRIORITY[current.reason]
        ? incoming.reason
        : current.reason;
    const invalidatedIds = mergeInvalidatedIds(current.invalidatedIds, incoming.invalidatedIds);
    return {
        reason,
        refreshLibraries: current.refreshLibraries || incoming.refreshLibraries,
        ...(invalidatedIds === undefined ? {} : { invalidatedIds }),
    };
}

function backoffDelayMs(failures: number): number {
    return Math.min(MAX_BACKOFF_MS, INITIAL_BACKOFF_MS * 2 ** Math.min(failures - 1, 5));
}

function retryAfterDelayMs(error: unknown): number {
    const seconds = error instanceof ApiError || error instanceof SessionError
        ? error.retryAfterSeconds
        : undefined;
    if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return 0;
    return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(seconds * 1000));
}

function isPermanentTicketError(error: unknown): boolean {
    if (error instanceof SessionError) return error.reason !== "unavailable";
    if (error instanceof ApiError) {
        return error.status !== undefined && PERMANENT_TICKET_STATUSES.has(error.status);
    }
    return false;
}

function frameText(data: unknown): string {
    if (typeof data === "string") return data;
    if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
    if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
    return "";
}

class CancelledWait extends Error {}

export class HomeRealtimeCoordinator {
    private readonly session: HomeRealtimeSession;
    private readonly refresh: (request: HomeRealtimeRefreshRequest) => Promise<void>;
    private readonly onCatalogChanged: ((invalidatedIds: readonly string[]) => void) | undefined;
    private readonly onAccessChanged: (() => void) | undefined;
    private readonly clock: Clock;
    private readonly socketFactory: RoomSocketFactory;
    private readonly debounceMs: number;
    private readonly isDeferred: () => boolean;
    private readonly stopAuthority: () => void;

    private homeActive = false;
    private visible = false;
    private stopped = false;
    private permanentlyStopped = false;

    private runController: AbortController | undefined;
    private closeActiveSocket: (() => void) | undefined;

    private cancelDebounce: (() => void) | undefined;
    private pendingTrigger: PendingTrigger | undefined;
    private followUpTrigger: PendingTrigger | undefined;
    private deferredTrigger: PendingTrigger | undefined;
    private refreshAbort: AbortController | undefined;

    constructor(options: HomeRealtimeOptions) {
        this.session = options.session;
        this.refresh = options.refresh;
        this.onCatalogChanged = options.onCatalogChanged;
        this.onAccessChanged = options.onAccessChanged;
        this.clock = options.clock ?? systemClock;
        this.socketFactory = options.socket ?? browserSocket;
        this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
        this.isDeferred = options.isDeferred ?? (() => false);
        this.stopAuthority = this.session.onAuthorityChange(() => {
            this.teardownConnection();
            this.cancelRefreshes();
            this.permanentlyStopped = false;
            this.syncConnection();
        });
    }

    setHomeActive(active: boolean): void {
        if (this.stopped || this.homeActive === active) return;
        this.homeActive = active;
        if (!active) {
            this.teardownConnection();
            this.cancelRefreshes();
            return;
        }
        this.syncConnection();
    }

    setVisible(visible: boolean): void {
        if (this.stopped || this.visible === visible) return;
        this.visible = visible;
        if (!visible) {
            this.teardownConnection();
            this.cancelRefreshes();
            return;
        }
        this.syncConnection();
        if (this.homeActive) {
            this.scheduleTrigger({ reason: "catch_up", refreshLibraries: true }, false);
        }
    }

    defer(request: PendingTrigger): void {
        if (this.stopped || !this.homeActive || !this.visible) return;
        this.deferredTrigger = mergeTriggers(this.deferredTrigger, request);
    }

    notifyOverlayClosed(): void {
        this.flushDeferred();
    }

    notifyLoadSettled(): void {
        this.flushDeferred();
    }

    cancelInFlightRefresh(): void {
        this.followUpTrigger = undefined;
        this.refreshAbort?.abort();
        this.refreshAbort = undefined;
    }

    private flushDeferred(): void {
        if (this.stopped || !this.homeActive || !this.visible || this.isDeferred()) return;
        const waiting = this.deferredTrigger;
        if (waiting === undefined) return;
        this.deferredTrigger = undefined;
        this.scheduleTrigger(waiting, true);
    }

    clearPendingRefresh(): void {
        this.clearDebounceTimer();
        this.pendingTrigger = undefined;
        this.followUpTrigger = undefined;
        this.deferredTrigger = undefined;
        this.refreshAbort?.abort();
        this.refreshAbort = undefined;
    }

    stop(): void {
        if (this.stopped) return;
        this.stopped = true;
        this.homeActive = false;
        this.stopAuthority();
        this.teardownConnection();
        this.cancelRefreshes();
    }

    private shouldConnect(): boolean {
        return !this.stopped
            && this.homeActive
            && this.visible
            && !this.permanentlyStopped
            && this.session.activeProfile !== undefined;
    }

    private syncConnection(): void {
        if (this.shouldConnect()) {
            if (this.runController === undefined) {
                const controller = new AbortController();
                this.runController = controller;
                void this.runLoop(controller);
            }
            return;
        }
        this.teardownConnection();
    }

    private teardownConnection(): void {
        this.closeActiveSocket?.();
        this.closeActiveSocket = undefined;
        this.runController?.abort();
        this.runController = undefined;
    }

    private clearDebounceTimer(): void {
        this.cancelDebounce?.();
        this.cancelDebounce = undefined;
    }

    private cancelRefreshes(): void {
        this.clearPendingRefresh();
    }

    private authorityCurrent(generation: number, profileId: string): boolean {
        return !this.stopped
            && this.session.authorityGeneration === generation
            && this.session.activeProfile?.id === profileId;
    }

    private scheduleTrigger(trigger: PendingTrigger, immediate: boolean): void {
        if (this.stopped || !this.homeActive || !this.visible) return;
        if (this.isDeferred()) {
            this.clearDebounceTimer();
            if (this.pendingTrigger !== undefined) {
                this.deferredTrigger = mergeTriggers(this.deferredTrigger, this.pendingTrigger);
                this.pendingTrigger = undefined;
            }
            this.deferredTrigger = mergeTriggers(this.deferredTrigger, trigger);
            return;
        }
        if (this.refreshAbort !== undefined) {
            this.followUpTrigger = mergeTriggers(this.followUpTrigger, trigger);
            return;
        }
        this.pendingTrigger = mergeTriggers(this.pendingTrigger, trigger);
        if (immediate) {
            this.clearDebounceTimer();
            this.flushPending();
            return;
        }
        this.clearDebounceTimer();
        this.cancelDebounce = this.clock.schedule(() => {
            this.cancelDebounce = undefined;
            this.flushPending();
        }, this.debounceMs);
    }

    private flushPending(): void {
        const trigger = this.pendingTrigger;
        if (trigger === undefined || this.stopped || !this.homeActive || !this.visible) return;
        this.pendingTrigger = undefined;
        if (this.isDeferred()) {
            this.deferredTrigger = mergeTriggers(this.deferredTrigger, trigger);
            return;
        }
        if (this.refreshAbort !== undefined) {
            this.followUpTrigger = mergeTriggers(this.followUpTrigger, trigger);
            return;
        }
        const profileId = this.session.activeProfile?.id;
        if (profileId === undefined) return;
        const generation = this.session.authorityGeneration;
        const controller = new AbortController();
        this.refreshAbort = controller;
        void this.refresh({
            reason: trigger.reason,
            refreshLibraries: trigger.refreshLibraries,
            ...(trigger.invalidatedIds === undefined ? {} : { invalidatedIds: trigger.invalidatedIds }),
            signal: controller.signal,
        }).catch(() => undefined).finally(() => {
            if (this.refreshAbort !== controller) return;
            this.refreshAbort = undefined;
            const followUp = this.followUpTrigger;
            this.followUpTrigger = undefined;
            if (followUp === undefined || controller.signal.aborted || !this.homeActive || !this.visible) return;
            if (!this.authorityCurrent(generation, profileId)) return;
            this.scheduleTrigger(followUp, true);
        });
    }

    private async runLoop(controller: AbortController): Promise<void> {
        const signal = controller.signal;
        let failures = 0;
        while (!signal.aborted && this.runController === controller && this.shouldConnect()) {
            const generation = this.session.authorityGeneration;
            const profileId = this.session.activeProfile?.id;
            if (profileId === undefined) break;

            const mintedAt = this.clock.now();
            let ticket: EventsSocketTicket;
            let retryAfterMs = 0;
            try {
                ticket = await this.session.call({
                    ...eventsOperations.eventsSocketTicket(),
                    profileScoped: true,
                    signal,
                });
            } catch (error) {
                if (signal.aborted || this.runController !== controller) break;
                if (!this.authorityCurrent(generation, profileId)) continue;
                if (isPermanentTicketError(error)) {
                    this.permanentlyStopped = true;
                    break;
                }
                retryAfterMs = retryAfterDelayMs(error);
                failures++;
                const waitMs = Math.max(backoffDelayMs(failures), retryAfterMs);
                if (!await this.waitBackoff(waitMs, signal, controller)) break;
                continue;
            }

            if (signal.aborted || this.runController !== controller) break;
            if (!this.authorityCurrent(generation, profileId)) continue;
            if (this.clock.now() - mintedAt >= ticket.expiresIn * 1000) {
                failures++;
                if (!await this.waitBackoff(backoffDelayMs(failures), signal, controller)) break;
                continue;
            }

            const outcome = await this.attachSocket(ticket, generation, profileId, controller, () => {
                failures = 0;
            });
            if (signal.aborted || this.runController !== controller || outcome === "aborted") break;
            if (outcome === "credential_invalid") {
                this.permanentlyStopped = true;
                break;
            }
            if (outcome === "access_changed" || outcome === "lifetime_ended") {
                failures = 0;
                continue;
            }
            failures++;
            if (!await this.waitBackoff(backoffDelayMs(failures), signal, controller)) break;
        }
        if (this.runController === controller) {
            this.runController = undefined;
        }
    }

    private async waitBackoff(ms: number, signal: AbortSignal, controller: AbortController): Promise<boolean> {
        try {
            await sleep(this.clock, ms, signal, () => new CancelledWait());
            return !signal.aborted && this.runController === controller && this.shouldConnect();
        } catch {
            return false;
        }
    }

    private attachSocket(
        ticket: EventsSocketTicket,
        generation: number,
        profileId: string,
        controller: AbortController,
        onSubscribed: () => void,
    ): Promise<SocketOutcome> {
        let handshake: { readonly url: string; readonly protocols: readonly [string, string] };
        try {
            handshake = eventsSocketHandshake(this.session.http.base.apiRoot, ticket, HOME_EVENTS_CHANNELS);
        } catch {
            return Promise.resolve("retryable");
        }
        return new Promise<SocketOutcome>((resolve) => {
            let ws: RoomWebSocket;
            try {
                ws = this.socketFactory(handshake.url, [...handshake.protocols]);
            } catch {
                resolve("retryable");
                return;
            }
            ws.binaryType = "arraybuffer";

            let settled = false;
            let subscribeSent = false;
            let subscribed = false;
            let accessChangedHandled = false;
            let lifetimeClosed = false;
            let cancelHandshake: (() => void) | undefined;
            let cancelLifetime: (() => void) | undefined;

            const cleanup = (): void => {
                ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null;
                cancelHandshake?.();
                cancelHandshake = undefined;
                cancelLifetime?.();
                cancelLifetime = undefined;
                if (this.closeActiveSocket === abortClose) {
                    this.closeActiveSocket = undefined;
                }
                controller.signal.removeEventListener("abort", abortClose);
            };

            const finish = (outcome: SocketOutcome): void => {
                if (settled) return;
                settled = true;
                cleanup();
                resolve(outcome);
            };

            const safeClose = (reason?: string): void => {
                try {
                    ws.close(NORMAL_CLOSURE, reason);
                } catch {
                    // Best-effort close on torn or invalid socket state.
                }
            };

            const abortClose = (): void => {
                finish("aborted");
                safeClose();
            };

            this.closeActiveSocket = abortClose;
            controller.signal.addEventListener("abort", abortClose, { once: true });

            const handshakeTimeoutMs = Math.min(ticket.expiresIn * 1000, MAX_HANDSHAKE_TIMEOUT_MS);
            cancelHandshake = this.clock.schedule(() => {
                cancelHandshake = undefined;
                finish("retryable");
                safeClose("handshake_timeout");
            }, handshakeTimeoutMs);

            const sendSubscribe = (): boolean => {
                if (subscribeSent) return true;
                subscribeSent = true;
                try {
                    ws.send(encodeEventsSubscribe(HOME_EVENTS_CHANNELS));
                    return true;
                } catch {
                    safeClose();
                    finish("retryable");
                    return false;
                }
            };

            ws.onopen = () => {
                cancelHandshake?.();
                cancelHandshake = undefined;
                if (settled || controller.signal.aborted || !this.authorityCurrent(generation, profileId)) {
                    abortClose();
                    return;
                }
                if (ws.protocol !== EVENTS_SOCKET_PROTOCOL) {
                    finish("retryable");
                    safeClose("protocol_error");
                    return;
                }
                cancelLifetime = this.clock.schedule(() => {
                    lifetimeClosed = true;
                    finish("lifetime_ended");
                    safeClose("lifetime_ended");
                }, ticket.maxConnectionSeconds * 1000);
                sendSubscribe();
            };

            ws.onmessage = (event) => {
                if (settled || controller.signal.aborted || !this.authorityCurrent(generation, profileId)) {
                    abortClose();
                    return;
                }
                const frame = decodeEventsServerFrame(frameText(event.data));
                switch (frame.type) {
                    case "hello":
                        if (frame.requiredAction !== "none" && !subscribeSent) {
                            sendSubscribe();
                        }
                        return;
                    case "subscribed":
                        if (!subscribed && frame.channels.some(ch => ch === "user_state" || ch === "catalog")) {
                            subscribed = true;
                            onSubscribed();
                            this.scheduleTrigger({ reason: "catch_up", refreshLibraries: true }, false);
                        }
                        return;
                    case "user_state_changed":
                        if (subscribed && frame.profileId === profileId) {
                            this.scheduleTrigger({ reason: "user_state", refreshLibraries: false }, false);
                        }
                        return;
                    case "catalog_changed":
                        if (subscribed) {
                            const ids = [frame.contentId, frame.seriesId].filter((id): id is string => id !== undefined);
                            this.onCatalogChanged?.(ids);
                            this.scheduleTrigger({
                                reason: "catalog",
                                refreshLibraries: true,
                                ...(ids.length === 0 ? {} : { invalidatedIds: ids }),
                            }, false);
                        }
                        return;
                    case "access_changed":
                        if (!accessChangedHandled) {
                            accessChangedHandled = true;
                            this.cancelInFlightRefresh();
                            this.onAccessChanged?.();
                            this.scheduleTrigger({ reason: "access_changed", refreshLibraries: true }, true);
                        }
                        finish("access_changed");
                        safeClose("access_changed");
                        return;
                    case "ignored":
                        return;
                }
            };

            ws.onclose = (event) => {
                if (settled) return;
                if (controller.signal.aborted || !this.authorityCurrent(generation, profileId)) {
                    finish("aborted");
                    return;
                }
                if (lifetimeClosed || event.code === EVENTS_CLOSE_LIFETIME_ENDED) {
                    finish("lifetime_ended");
                    return;
                }
                if (event.code === EVENTS_CLOSE_ACCESS_CHANGED) {
                    if (!accessChangedHandled) {
                        accessChangedHandled = true;
                        this.cancelInFlightRefresh();
                        this.onAccessChanged?.();
                        this.scheduleTrigger({ reason: "access_changed", refreshLibraries: true }, true);
                    }
                    finish("access_changed");
                    return;
                }
                if (event.code === EVENTS_CLOSE_CREDENTIAL_INVALID) {
                    finish("credential_invalid");
                    return;
                }
                finish("retryable");
            };
        });
    }
}
