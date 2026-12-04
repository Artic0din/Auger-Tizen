import { ApiError } from "../api/errors.ts";
import { notificationOperations as api } from "../api/notificationOperations.ts";
import type { NotificationItem, NotificationPage } from "../contracts/v2/notifications.ts";
import { shownLocale } from "../i18n/format.ts";
import { translate } from "../i18n/translate.ts";
import type { NativeSession } from "../session/session.ts";
import type { FocusItem, FocusTarget, View } from "./browseFocus.ts";
import { actionButton, artwork, errorView, statusView, zoneNode } from "./browseViews.ts";
import { pageLoadingView } from "./browseRoutes.ts";
import { defaultArtwork } from "./defaultArtwork.ts";
import { errorMessage, errorState, type ErrorState } from "./errorState.ts";
import { el } from "./screen.ts";

/** A browse mount belongs to one profile. A later count response cannot undo an optimistic read. */
export class NotificationBadge {
    count = 0;
    enabled = false;
    private revision = 0;
    private pending = 0;
    private probeRevision = 0;
    private inFlight: { readonly revision: number; readonly promise: Promise<void> } | undefined;
    private readonly session: NativeSession;
    private readonly signal: AbortSignal;
    private readonly changed: () => void;
    private readonly countListeners = new Set<(count: number) => void>();
    constructor(session: NativeSession, signal: AbortSignal, changed: () => void) {
        this.session = session;
        this.signal = signal;
        this.changed = changed;
    }

    onCount(listener: (count: number) => void): () => void {
        this.countListeners.add(listener);
        return () => { this.countListeners.delete(listener); };
    }

    async probe(): Promise<void> {
        const probe = ++this.probeRevision;
        let enabled = this.enabled;
        try {
            enabled = await this.session.call({ ...api.capabilities(), profileScoped: true, signal: this.signal });
        } catch (error) {
            if (error instanceof ApiError && (error.status === 403 || error.status === 404)) enabled = false;
        }
        if (this.signal.aborted || probe !== this.probeRevision) return;
        this.enabled = enabled;
        if (!enabled) { this.revision++; this.count = 0; }
        this.changed();
        await this.refresh();
    }

    async refresh(): Promise<void> {
        if (!this.enabled || this.signal.aborted) return;
        if (this.inFlight !== undefined && this.inFlight.revision === this.revision) {
            return this.inFlight.promise;
        }
        const revision = ++this.revision;
        const entry = {
            revision,
            promise: (async () => {
                try {
                    const count = await this.session.call({ ...api.unreadCount(), profileScoped: true, signal: this.signal });
                    if (this.signal.aborted || revision !== this.revision || this.pending) return;
                    this.count = count;
                    this.changed();
                    for (const listener of [...this.countListeners]) listener(count);
                } catch { /* Keep the last known badge until the next refresh. */ }
                finally {
                    if (this.inFlight?.revision === revision) this.inFlight = undefined;
                }
            })(),
        };
        this.inFlight = entry;
        return entry.promise;
    }

    beginWrite(): void { this.revision++; this.pending++; }
    endWrite(): void { this.revision++; this.pending--; }
}

export class NotificationsInbox {
    private readonly session: NativeSession;
    private readonly badge: NotificationBadge;
    private readonly changed: (focus?: FocusTarget) => void;
    private readonly lifetime = new AbortController();
    private readonly stopCount: () => void;
    private read: AbortController | undefined;
    private page: NotificationPage | undefined;
    private failure: ErrorState | undefined;
    private writeFailure: string | undefined;
    private writes = 0;
    private bulk = false;
    private covered = false;
    private markedThroughAt: number | undefined;
    private reloadNeeded = false;
    private readonly queuedReads: { readonly item: NotificationItem; readonly now: number }[] = [];
    private endObserver: IntersectionObserver | undefined;

    constructor(session: NativeSession, badge: NotificationBadge, changed: (focus?: FocusTarget) => void) {
        this.session = session;
        this.badge = badge;
        this.changed = changed;
        this.stopCount = badge.onCount(count => {
            if (this.lifetime.signal.aborted || count <= 0) return;
            if (this.page !== undefined && this.page.readCutoff === undefined) {
                this.reloadNeeded = true;
                if (!this.covered) {
                    this.read?.abort();
                    this.read = undefined;
                    void this.load(true);
                }
            }
        });
    }

    arrive(): void {
        this.covered = false;
        if ((!this.page || this.reloadNeeded) && !this.read) void this.load(this.reloadNeeded);
    }

    cover(): void {
        this.covered = true;
        this.endObserver?.disconnect();
        this.read?.abort();
        this.read = undefined;
    }

    retire(): void {
        this.cover();
        this.stopCount();
        this.queuedReads.length = 0;
        this.lifetime.abort();
    }

    private async load(reset = false): Promise<void> {
        if (this.read || this.lifetime.signal.aborted || (!reset && this.page && !this.page.nextCursor)) return;
        const request = new AbortController();
        this.read = request;
        const cursor = reset ? undefined : this.page?.nextCursor;
        let nextFocus: FocusTarget | undefined;
        this.changed();
        try {
            const page = await this.session.call({ ...api.list(cursor), profileScoped: true, signal: request.signal });
            if (request.signal.aborted) return;
            if (page.items.some(row => row.profileId !== this.session.activeProfile?.id)) throw new Error("Unexpected notification profile");
            if (cursor && page.nextCursor === cursor) throw new Error("Notification cursor did not advance");
            const current = reset ? undefined : this.page;
            const existing = current?.items ?? [];
            const known = new Set(existing.map(row => row.id));
            const added = page.items.filter(row => !known.has(row.id));
            if (!reset && this.markedThroughAt !== undefined) for (const row of added) row.readAt ??= this.markedThroughAt;
            if (reset) {
                this.markedThroughAt = undefined;
                this.reloadNeeded = false;
            }
            if (this.failure && added[0] && document.activeElement?.getAttribute("data-focus") === "retry") {
                nextFocus = { zone: "inbox", key: added[0].id };
            }
            this.failure = undefined;
            this.page = { ...page, readCutoff: current ? current.readCutoff : page.readCutoff, items: [...existing, ...added] };
        } catch (error) {
            if (!request.signal.aborted) this.failure = errorState(error);
        } finally {
            if (this.read === request) { this.read = undefined; this.changed(nextFocus); }
        }
    }

    private async mark(item: NotificationItem | undefined, now: number): Promise<void> {
        const page = this.page;
        if (!page) return;
        if (item && this.bulk) {
            if (item.readAt === undefined && !this.queuedReads.some(entry => entry.item.id === item.id)) {
                this.queuedReads.push({ item, now });
            }
            return;
        }
        if (this.bulk || (item ? item.readAt !== undefined : this.writes || !page.readCutoff)) return;
        const decrement = item && this.badge.count > 0 ? 1 : 0;
        this.writes++;
        this.badge.beginWrite();
        this.writeFailure = undefined;
        if (item) { item.readAt = now; this.badge.count -= decrement; }
        else this.bulk = true;
        this.changed();
        let bulkSucceeded = false;
        try {
            const operation = item ? api.markRead(item.id) : api.markAllRead(page.readCutoff!);
            await this.session.call({ ...operation, profileScoped: true, replayAfterRefresh: false, signal: this.lifetime.signal });
            if (!item && !this.lifetime.signal.aborted) {
                bulkSucceeded = true;
                this.markedThroughAt = now;
                for (const row of this.page?.items ?? []) row.readAt ??= now;
                if (this.page) this.page = { ...this.page, readCutoff: undefined };
                this.badge.count = 0;
            }
        } catch (error) {
            if (!this.lifetime.signal.aborted) {
                if (item) { item.readAt = undefined; this.badge.count += decrement; }
                this.writeFailure = errorMessage(errorState(error));
            }
        } finally {
            this.badge.endWrite();
            this.writes--;
            const wasBulk = !item;
            if (wasBulk) this.bulk = false;
            const pendingReads = wasBulk ? this.queuedReads.splice(0) : [];
            if (this.lifetime.signal.aborted) {
                // Back can cancel delivery of the reply after the server committed the write.
                void this.badge.refresh();
            } else {
                const first = this.page?.items[0];
                const relocate = wasBulk && bulkSucceeded && document.activeElement?.getAttribute("data-focus") === "mark-all";
                this.changed(relocate && first ? { zone: "inbox", key: first.id } : undefined);
                if (bulkSucceeded) {
                    void this.badge.refresh();
                } else if (wasBulk) {
                    for (const queued of pendingReads) void this.mark(queued.item, queued.now);
                }
            }
        }
    }

    view(baseUrl: string, now: number, back: () => void, open: (item: NotificationItem) => void): View {
        this.endObserver?.disconnect();
        const page = this.page;
        if (!page && !this.read && this.failure) return errorView("notifications:failed", this.failure, () => void this.load(), back);
        if (!page) return pageLoadingView("notifications:loading", "Loading notifications", back);
        const controls: FocusItem[] = [];
        if (page.items.length > 0 && page.readCutoff && (this.badge.count > 0 || page.items.some(row => row.readAt === undefined))) {
            const all = actionButton("mark-all", "Mark all read", () => void this.mark(undefined, now));
            all.element.setAttribute("aria-disabled", String(this.writes > 0));
            controls.push(all);
        }
        const rows = page.items.map(item => notificationRow(item, baseUrl, now, () => {
            void this.mark(item, now);
            open(item);
        }));
        if (!controls.length && !rows.length) return statusView("notifications", "Notifications", ["No notifications"], [actionButton("back", translate("common.back"), back)], back);
        controls.push(...rows);
        if (this.failure) {
            const retry = actionButton("retry", translate("common.retry"), () => void this.load(this.reloadNeeded));
            retry.element.setAttribute("aria-disabled", String(this.read !== undefined));
            controls.push(retry);
        }
        const content: HTMLElement[] = [el("h1", "browse-title", "Notifications")];
        const message = this.writeFailure ?? (this.failure ? errorMessage(this.failure) : undefined);
        if (message) {
            const notice = el("p", "browse-text browse-error", message);
            notice.setAttribute("role", "alert");
            content.push(notice);
        }
        content.push(zoneNode("inbox-rows", controls));
        if (this.read) {
            const loading = el("p", "browse-text", translate("common.loading"));
            loading.setAttribute("role", "status");
            content.push(loading);
        }
        if (page.nextCursor && !this.read && !this.failure) {
            // Like the catalog feed, page when scrolling brings the last rows on screen.
            this.endObserver = new IntersectionObserver(entries => {
                if (entries.some(entry => entry.isIntersecting && entry.target.isConnected)) void this.load();
            });
            for (const row of rows.slice(-2)) this.endObserver.observe(row.element);
        }
        return { name: "notifications", content, zones: [{ id: "inbox", layout: "column", items: controls }], focus: { zone: "inbox", key: controls[0]!.key }, back };
    }
}

function notificationRow(item: NotificationItem, baseUrl: string, now: number, select: () => void): FocusItem {
    const episode = item.type === "episode.available";
    const title = episode ? item.seriesTitle || "New episode" : item.type === "request.fulfilled" ? "Request fulfilled"
        : item.type === "webhook.auto_disabled" ? "Webhook disabled" : "Notification";
    const row = actionButton(item.id, title, select);
    row.element.classList.add("inbox-row");
    row.element.dataset.unread = String(item.readAt === undefined);
    const tag = item.seasonNumber !== undefined && item.episodeNumber !== undefined ? `S${item.seasonNumber}E${item.episodeNumber}` : undefined;
    const subtitle = episode ? [tag, item.episodeTitle].filter(Boolean).join(" • ") : item.episodeTitle ?? item.seriesTitle;
    const copy = el("span", "inbox-copy");
    copy.append(el("strong", "", title));
    if (subtitle) copy.append(el("span", "", subtitle));
    row.element.replaceChildren();
    if (episode) row.element.append(artwork("inbox-poster", item.posterUrl, baseUrl, defaultArtwork("tv"), item.posterThumbhash));
    const age = Math.max(0, Math.floor((now - item.createdAt) / 60000));
    const time = age < 1 ? "Now" : age < 60 ? `${age}m` : age < 1440 ? `${Math.floor(age / 60)}h` : age < 10080 ? `${Math.floor(age / 1440)}d`
        : new Intl.DateTimeFormat(shownLocale(), { month: "short", day: "numeric" }).format(item.createdAt);
    row.element.append(copy, el("span", "inbox-time", time));
    if (item.readAt === undefined) {
        const dot = el("span", "inbox-unread");
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "Unread");
        row.element.append(dot);
    }
    return row;
}
