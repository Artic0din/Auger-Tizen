// Watch Party playback boundary between WatchPartySession (watchPartyPlayback.ts) and the video controller.
// Mirrors silo-apple WatchPartyPlaybackAdapter.swift:405-515.

import {
    EMPTY_WATCH_PARTY_SNAPSHOT,
    isActionPermitted,
    samePlaybackContext,
    type WatchPartyPlaybackAction,
    type WatchPartyPlaybackContext,
    WatchPartyPlaybackError,
    type WatchPartyPlaybackSnapshot,
    type WatchPartyRequestOutcome,
    type WatchPartySeekOrigin,
} from "./watchPartySync.ts";

export interface WatchPartyPlaybackHost {
    prepareWatchParty(context: WatchPartyPlaybackContext, adapter: WatchPartyPlaybackAdapter): void;
    applyWatchPartyTransport(
        action: WatchPartyPlaybackAction,
        context: WatchPartyPlaybackContext,
        origin: WatchPartySeekOrigin,
    ): Promise<WatchPartyPlaybackSnapshot>;
    canSeekWatchPartyLocally(position: number): boolean;
    correctWatchPartyPlayback(
        position: number,
        seekBand: number,
        context: WatchPartyPlaybackContext,
    ): Promise<WatchPartyPlaybackSnapshot>;
    cancelWatchPartyCorrection(): void;
    noteWatchPartyRoomSeekArrived(position: number): void;
    watchPartyRoomCommandStarts(position: number | undefined): void;
    releaseWatchPartyHeldSeek(): void;
    nudgeWatchPartyPlayback(drift: number): void;
    watchPartyTargetReachableInPlace(position: number): boolean;
    restoreWatchPartyPlaybackIfNeeded(position: number): void;
    stopWatchPartyPlayback(adapter: WatchPartyPlaybackAdapter): void;
}

export class WatchPartyPlaybackAdapter {
    private readonly host: WatchPartyPlaybackHost;
    private _context: WatchPartyPlaybackContext | undefined;
    private _snapshot: WatchPartyPlaybackSnapshot = EMPTY_WATCH_PARTY_SNAPSHOT;
    canPlayPause = false;
    canSeek = false;

    onSnapshot?: (snapshot: WatchPartyPlaybackSnapshot) => void;
    onSessionCommitted?: (sessionId: string) => void;
    /** Returns whether the room session sent the request over its open socket. */
    onUserTransport?: (action: WatchPartyPlaybackAction, sourceTime: number, isPaused: boolean) => boolean;
    onLocalExit?: () => void;
    onResyncRequired?: () => void;
    onFailure?: (reason: string | undefined, message: string) => void;

    constructor(host: WatchPartyPlaybackHost) {
        this.host = host;
    }

    get context(): WatchPartyPlaybackContext | undefined {
        return this._context;
    }

    get snapshot(): WatchPartyPlaybackSnapshot {
        return this._snapshot;
    }

    prepare(context: WatchPartyPlaybackContext): void {
        if (samePlaybackContext(this._context, context)) return;
        this._context = context;
        this._snapshot = EMPTY_WATCH_PARTY_SNAPSHOT;
        this.host.prepareWatchParty(context, this);
    }

    async apply(
        action: WatchPartyPlaybackAction,
        origin: WatchPartySeekOrigin = "room",
    ): Promise<WatchPartyPlaybackSnapshot> {
        const context = this._context;
        if (context === undefined) throw new WatchPartyPlaybackError("invalidated");
        return this.host.applyWatchPartyTransport(action, context, origin);
    }

    canSeekLocally(position: number): boolean {
        return this.host.canSeekWatchPartyLocally(position);
    }

    async correct(position: number, seekBand: number): Promise<WatchPartyPlaybackSnapshot> {
        const context = this._context;
        if (context === undefined) throw new WatchPartyPlaybackError("invalidated");
        return this.host.correctWatchPartyPlayback(position, seekBand, context);
    }

    cancelCorrection(): void {
        this.host.cancelWatchPartyCorrection();
    }

    roomSeekArrived(position: number): void {
        this.host.noteWatchPartyRoomSeekArrived(position);
    }

    roomCommandStarts(position: number | undefined): void {
        this.host.watchPartyRoomCommandStarts(position);
    }

    releaseHeldSeek(): void {
        this.host.releaseWatchPartyHeldSeek();
    }

    nudge(drift: number): void {
        this.host.nudgeWatchPartyPlayback(drift);
    }

    canReachInPlace(position: number): boolean {
        return this.host.watchPartyTargetReachableInPlace(position);
    }

    restoreIfNeeded(position: number): void {
        if (this._context === undefined) return;
        this.host.restoreWatchPartyPlaybackIfNeeded(position);
    }

    /** Return true even when denied: the caller must never fall through to solo transport. */
    request(action: WatchPartyPlaybackAction, isPaused?: boolean): boolean {
        return this.submit(action, isPaused) !== "solo";
    }

    submit(action: WatchPartyPlaybackAction, isPaused?: boolean): WatchPartyRequestOutcome {
        if (this._context === undefined) return "solo";
        // Play from natural EOF would re-anchor the room at a finished position; seek is how a member leaves EOF.
        if (action.kind === "play" && this._snapshot.isEnded) return "dropped";
        if (!isActionPermitted(action, this.canPlayPause, this.canSeek)) return "dropped";
        const sent = this.onUserTransport?.(action, this._snapshot.sourceTime, isPaused ?? !this._snapshot.isPlaying) === true;
        return sent ? "sent" : "dropped";
    }

    stop(): void {
        this._context = undefined;
        this.host.stopWatchPartyPlayback(this);
        this.update(EMPTY_WATCH_PARTY_SNAPSHOT);
    }

    update(value: WatchPartyPlaybackSnapshot): void {
        const priorSession = this._snapshot.sessionId;
        this._snapshot = value;
        if (value.sessionId !== undefined && value.sessionId !== priorSession) {
            this.onSessionCommitted?.(value.sessionId);
        }
        this.onSnapshot?.(value);
    }

    playerDidExit(): void {
        if (this._context === undefined) return;
        this._context = undefined;
        this._snapshot = EMPTY_WATCH_PARTY_SNAPSHOT;
        this.onLocalExit?.();
    }

    notifyResyncRequired(): void {
        this.onResyncRequired?.();
    }

    notifyFailure(reason: string | undefined, message: string): void {
        this.onFailure?.(reason, message);
    }
}
