import { ApiError } from "../api/errors.ts";
import { notificationOperations as api } from "../api/notificationOperations.ts";
import type { NotificationItem, NotificationPage } from "../contracts/v2/notifications.ts";
import { shownLocale } from "../i18n/format.ts";
import { translate } from "../i18n/translate.ts";
import type { NativeSession } from "../session/session.ts";
import type { FocusItem, FocusTarget, View } from "./browseFocus.ts";
import { actionButton, artwork, errorView, statusView } from "./browseViews.ts";
import { pageLoadingView } from "./browseRoutes.ts";
import { defaultArtwork } from "./defaultArtwork.ts";
import { errorMessage, errorState, type ErrorState, writeMayHaveApplied } from "./errorState.ts";
import { el } from "./screen.ts";

/** A browse mount belongs to one profile. A later count response cannot undo an optimistic read. */
export class NotificationBadge {
    count = 0;
    enabled = false;
    private revision = 0;
    private writeEndRevision = 0;
    private pending = 0;
    private probeRevision = 0;
    private droppedDuringWrite = false;
    private droppedFromProbe = false;
    private inFlight: { readonly revision: number; fromProbe: boolean; promise: Promise<void> } | undefined;
    private readonly session: NativeSession;
    private readonly signal: AbortSignal;
    private readonly changed: () => void;
    private readonly countListeners = new Set<(count: number, previousCount: number, fromProbe: boolean) => void>();
    constructor(session: NativeSession, signal: AbortSignal, changed: () => void) {
        this.session = session;
        this.signal = signal;
        this.changed = changed;
    }

    onCount(listener: (count: number, previousCount: number, fromProbe: boolean) => void): () => void {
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
        await this.refresh(true);
    }

    async refresh(fromProbe = false): Promise<void> {
        if (!this.enabled || this.signal.aborted) return;
        if (this.inFlight !== undefined && this.inFlight.revision === this.revision) {
            if (fromProbe) this.inFlight.fromProbe = true;
            return this.inFlight.promise;
        }
        const revision = ++this.revision;
        const entry: { readonly revision: number; fromProbe: boolean; promise: Promise<void> } = {
            revision,
            fromProbe,
            promise: Promise.resolve(),
        };
        entry.promise = (async () => {
            try {
                const count = await this.session.call({ ...api.unreadCount(), profileScoped: true, signal: this.signal });
                if (this.signal.aborted) return;
                if (revision !== this.revision || this.pending) {
                    if (this.pending === 0) {
                        if (this.inFlight !== undefined && this.inFlight.revision === this.revision) {
                            if (entry.fromProbe) this.inFlight.fromProbe = true;
                        } else if (this.revision === this.writeEndRevision) {
                            this.droppedDuringWrite = false;
                            this.droppedFromProbe = false;
                            if (this.inFlight?.revision === revision) this.inFlight = undefined;
                            void this.refresh(entry.fromProbe);
                        }
                        return;
                    }
                    this.droppedDuringWrite = true;
                    if (entry.fromProbe) this.droppedFromProbe = true;
                    return;
                }
                this.droppedDuringWrite = false;
                this.droppedFromProbe = false;
                const previousCount = this.count;
                this.count = count;
                this.changed();
                for (const listener of [...this.countListeners]) listener(count, previousCount, entry.fromProbe);
            } catch { /* Keep the last known badge until the next refresh. */ }
            finally {
                if (this.inFlight?.revision === revision) this.inFlight = undefined;
            }
        })();
        this.inFlight = entry;
        return entry.promise;
    }

    beginWrite(): void { this.revision++; this.pending++; }
    endWrite(): void { this.writeEndRevision = ++this.revision; this.pending--; }
    consumeDroppedDuringWrite(): { readonly retry: boolean; readonly fromProbe: boolean } {
        const result = { retry: this.droppedDuringWrite, fromProbe: this.droppedFromProbe };
        this.droppedDuringWrite = false;
        this.droppedFromProbe = false;
        return result;
    }
}

export class NotificationsInbox {
    private readonly session: NativeSession;
    private readonly badge: NotificationBadge;
    private readonly changed: (focus?: FocusTarget) => void;
    private readonly lifetime = new AbortController();
    private readonly stopCount: () => void;
    private read: AbortController | undefined;
    private readIsReset = false;
    private page: NotificationPage | undefined;
    private failure: ErrorState | undefined;
    private writeFailure: string | undefined;
    private writes = 0;
    private bulk = false;
    private covered = false;
    private markedThroughAt: number | undefined;
    private reloadNeeded = false;
    private recheckAfterReset = false;
    private badgeRefreshNeeded = false;
    private readonly queuedReads: { readonly item: NotificationItem; readonly now: number }[] = [];
    private readonly deferredReads: { readonly item: NotificationItem; readonly now: number }[] = [];
    private readonly pendingItemReads = new Map<string, number>();
    private readonly completedItemReads = new Map<string, number>();
    private readonly optimisticRows = new WeakSet<NotificationItem>();
    private readonly rowCache = new Map<string, { readonly item: FocusItem; timeEl: HTMLElement; contentKey: string; unread: boolean; timeText: string; select: () => void }>();
    private readonly rowsNode = el("div", "inbox-rows");
    private markAllAction: (() => void) | undefined;
    private readonly markAllButton = actionButton("mark-all", "Mark all read", () => this.markAllAction?.());
    private retryButton: FocusItem | undefined;
    private endObserver: IntersectionObserver | undefined;

    constructor(session: NativeSession, badge: NotificationBadge, changed: (focus?: FocusTarget) => void) {
        this.session = session;
        this.badge = badge;
        this.changed = changed;
        this.stopCount = badge.onCount((count, previousCount, fromProbe) => {
            if (this.lifetime.signal.aborted || count <= 0 || this.page === undefined) return;
            const loadedUnread = this.page.items.filter(row => row.readAt === undefined).length;
            const hasNewer = fromProbe && (count > previousCount || (this.page.nextCursor === undefined && count > loadedUnread));
            if (this.page.readCutoff === undefined || hasNewer) {
                this.reloadNeeded = true;
                if (!this.covered && this.writes === 0) {
                    if (fromProbe || !this.readIsReset) {
                        this.read?.abort();
                        this.read = undefined;
                        void this.load(true);
                    } else {
                        this.recheckAfterReset = true;
                    }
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
        this.readIsReset = false;
    }

    retire(): void {
        this.cover();
        this.stopCount();
        this.rowCache.clear();
        this.queuedReads.length = 0;
        this.deferredReads.length = 0;
        this.pendingItemReads.clear();
        this.completedItemReads.clear();
        this.lifetime.abort();
    }

    private async load(reset = false): Promise<void> {
        if (this.read || this.lifetime.signal.aborted || (!reset && this.page && !this.page.nextCursor)) return;
        const request = new AbortController();
        this.read = request;
        this.readIsReset = reset;
        const cursor = reset ? undefined : this.page?.nextCursor;
        let nextFocus: FocusTarget | undefined;
        let reconciledReset = false;
        this.changed();
        try {
            const page = await this.session.call({ ...api.list(cursor), profileScoped: true, signal: request.signal });
            if (request.signal.aborted) return;
            if (page.items.some(row => row.profileId !== this.session.activeProfile?.id)) throw new Error("Unexpected notification profile");
            if (cursor && page.nextCursor === cursor) throw new Error("Notification cursor did not advance");
            const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
            const focusedKey = activeEl !== null && this.rowsNode.contains(activeEl) ? activeEl.getAttribute("data-focus") : null;
            const current = reset ? undefined : this.page;
            const existing = current?.items ?? [];
            const known = new Set(existing.map(row => row.id));
            const added: NotificationItem[] = [];
            for (const row of page.items) {
                if (known.has(row.id)) continue;
                known.add(row.id);
                const completedAt = this.completedItemReads.get(row.id);
                if (completedAt !== undefined) {
                    row.readAt ??= completedAt;
                } else {
                    const pendingAt = this.pendingItemReads.get(row.id);
                    if (pendingAt !== undefined && row.readAt === undefined) {
                        row.readAt = pendingAt;
                        this.optimisticRows.add(row);
                    }
                }
                added.push(row);
            }
            if (!reset && this.markedThroughAt !== undefined) for (const row of added) row.readAt ??= this.markedThroughAt;
            if (reset) {
                this.markedThroughAt = undefined;
                this.reloadNeeded = false;
                const survivingIds = new Set(added.map(row => row.id));
                for (const id of this.rowCache.keys()) {
                    if (!survivingIds.has(id)) this.rowCache.delete(id);
                }
                if (focusedKey && survivingIds.has(focusedKey)) {
                    nextFocus = { zone: "inbox", key: focusedKey };
                }
            }
            if (this.failure && added[0] && focusedKey === "retry") {
                nextFocus = { zone: "inbox", key: added[0].id };
            }
            this.failure = undefined;
            this.page = { ...page, readCutoff: current ? current.readCutoff : page.readCutoff, items: [...existing, ...added] };
            reconciledReset = reset;
        } catch (error) {
            if (!request.signal.aborted) this.failure = errorState(error);
        } finally {
            if (this.read === request) {
                this.read = undefined;
                this.readIsReset = false;
                this.changed(nextFocus);
                const recheck = reconciledReset && this.recheckAfterReset;
                if (reconciledReset) this.recheckAfterReset = false;
                if (reconciledReset && this.deferredReads.length > 0 && !this.lifetime.signal.aborted) {
                    for (const queued of this.deferredReads.splice(0)) {
                        const fresh = this.page?.items.find(row => row.id === queued.item.id);
                        if (fresh) {
                            if (fresh.readAt === undefined) void this.mark(fresh, queued.now);
                        } else {
                            // Persist older-page selections without waiting for the viewer to paginate back.
                            void this.mark(queued.item, queued.now);
                        }
                    }
                }
                if (recheck && !this.covered && this.writes === 0 && !this.lifetime.signal.aborted && this.page !== undefined) {
                    const loadedUnread = this.page.items.filter(row => row.readAt === undefined).length;
                    if (this.badge.count > loadedUnread && this.page.nextCursor === undefined) {
                        this.reloadNeeded = true;
                        void this.load(true);
                    }
                }
            }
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
        if (!item && this.readIsReset && this.read) {
            this.read.abort();
            this.read = undefined;
            this.readIsReset = false;
            this.reloadNeeded = true;
        }
        const onCurrentPage = item !== undefined && page.items.includes(item);
        const decrement = onCurrentPage && this.badge.count > 0 ? 1 : 0;
        this.writes++;
        this.badge.beginWrite();
        this.writeFailure = undefined;
        if (item) {
            item.readAt = now;
            this.optimisticRows.add(item);
            this.pendingItemReads.set(item.id, now);
            this.badge.count -= decrement;
        } else this.bulk = true;
        this.changed();
        let bulkSucceeded = false;
        let ambiguousFailure = false;
        try {
            const operation = item ? api.markRead(item.id) : api.markAllRead(page.readCutoff!);
            await this.session.call({ ...operation, profileScoped: true, replayAfterRefresh: false, signal: this.lifetime.signal });
            if (item) {
                this.completedItemReads.set(item.id, now);
            } else if (!this.lifetime.signal.aborted) {
                bulkSucceeded = true;
                this.markedThroughAt = now;
                for (const row of this.page?.items ?? []) row.readAt ??= now;
                if (this.page) this.page = { ...this.page, readCutoff: undefined };
                this.badge.count = 0;
            }
        } catch (error) {
            if (!this.lifetime.signal.aborted) {
                if (writeMayHaveApplied(error)) {
                    ambiguousFailure = true;
                    this.reloadNeeded = true;
                    this.writeFailure = errorMessage(errorState(error));
                } else {
                    if (item) {
                        item.readAt = undefined;
                        this.optimisticRows.delete(item);
                        const current = this.page?.items.find(row => row.id === item.id);
                        if (current && this.optimisticRows.has(current)) {
                            this.optimisticRows.delete(current);
                            current.readAt = undefined;
                        }
                        this.badge.count += decrement;
                    }
                    this.writeFailure = errorMessage(errorState(error));
                }
            }
        } finally {
            if (item) {
                this.pendingItemReads.delete(item.id);
                this.optimisticRows.delete(item);
                const current = this.page?.items.find(row => row.id === item.id);
                if (current) this.optimisticRows.delete(current);
            }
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
                if (wasBulk && !bulkSucceeded && pendingReads.length > 0) {
                    if (ambiguousFailure || this.reloadNeeded) {
                        for (const queued of pendingReads) {
                            if (!this.deferredReads.some(entry => entry.item.id === queued.item.id)) {
                                this.deferredReads.push(queued);
                            }
                        }
                    } else {
                        for (const queued of pendingReads) void this.mark(queued.item, queued.now);
                    }
                }
                if (item && !onCurrentPage) this.badgeRefreshNeeded = true;
                const dropped = this.writes === 0 ? this.badge.consumeDroppedDuringWrite() : { retry: false, fromProbe: false };
                const needBadge = this.writes === 0 && this.badgeRefreshNeeded;
                if (needBadge) this.badgeRefreshNeeded = false;
                if (this.writes === 0 && (ambiguousFailure || this.reloadNeeded)) {
                    void this.badge.refresh(dropped.fromProbe);
                    if (!this.covered) {
                        this.read?.abort();
                        this.read = undefined;
                        void this.load(true);
                    }
                } else if (bulkSucceeded || dropped.retry || needBadge) {
                    void this.badge.refresh(dropped.fromProbe);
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
        if (page.items.length > 0 && page.readCutoff && (page.items.some(row => row.readAt === undefined) || (page.nextCursor !== undefined && this.badge.count > 0))) {
            this.markAllAction = () => void this.mark(undefined, now);
            this.markAllButton.element.setAttribute("aria-disabled", String(this.writes > 0));
            controls.push(this.markAllButton);
        }
        const rows = page.items.map(item => this.rowFor(item, baseUrl, now, () => {
            void this.mark(item, now);
            open(item);
        }));
        if (!controls.length && !rows.length) {
            if (page.nextCursor && !this.failure) {
                if (!this.read) void this.load();
                return pageLoadingView("notifications:loading", "Loading notifications", back);
            }
            if (this.failure) return errorView("notifications:failed", this.failure, () => void this.load(this.reloadNeeded), back);
            return statusView("notifications", "Notifications", ["No notifications"], [actionButton("back", translate("common.back"), back)], back);
        }
        controls.push(...rows);
        if (this.failure) {
            const label = translate("common.retry");
            if (this.retryButton === undefined || this.retryButton.element.textContent !== label) {
                this.retryButton = actionButton("retry", label, () => void this.load(this.reloadNeeded));
            }
            this.retryButton.element.setAttribute("aria-disabled", String(this.read !== undefined));
            controls.push(this.retryButton);
        }
        const content: HTMLElement[] = [el("h1", "browse-title", "Notifications")];
        const message = this.writeFailure ?? (this.failure ? errorMessage(this.failure) : undefined);
        if (message) {
            const notice = el("p", "browse-text browse-error", message);
            notice.setAttribute("role", "alert");
            content.push(notice);
        }
        syncChildren(this.rowsNode, controls.map(item => item.element));
        content.push(this.rowsNode);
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

    private rowFor(item: NotificationItem, baseUrl: string, now: number, select: () => void): FocusItem {
        const unread = item.readAt === undefined;
        const timeText = formatNotificationTime(item.createdAt, now);
        const contentKey = `${item.type}\0${item.seriesTitle ?? ""}\0${item.episodeTitle ?? ""}\0${item.seasonNumber ?? ""}\0${item.episodeNumber ?? ""}\0${item.posterUrl ?? ""}\0${item.posterThumbhash ?? ""}`;
        const cached = this.rowCache.get(item.id);
        if (cached !== undefined) {
            cached.select = select;
            if (cached.contentKey !== contentKey) {
                cached.contentKey = contentKey;
                cached.unread = unread;
                cached.timeText = timeText;
                cached.timeEl = populateNotificationRow(cached.item.element, item, baseUrl, timeText);
                return cached.item;
            }
            if (cached.unread !== unread) {
                cached.unread = unread;
                syncRowUnread(cached.item.element, unread);
            }
            if (cached.timeText !== timeText) {
                cached.timeText = timeText;
                cached.timeEl.textContent = timeText;
            }
            return cached.item;
        }
        const entry = { item: undefined as unknown as FocusItem, timeEl: undefined as unknown as HTMLElement, contentKey, unread, timeText, select };
        const built = notificationRow(item, baseUrl, timeText, () => entry.select());
        entry.item = built.row;
        entry.timeEl = built.timeEl;
        this.rowCache.set(item.id, entry);
        return entry.item;
    }
}

function formatNotificationTime(createdAt: number, now: number): string {
    const age = Math.max(0, Math.floor((now - createdAt) / 60000));
    return age < 1 ? "Now" : age < 60 ? `${age}m` : age < 1440 ? `${Math.floor(age / 60)}h` : age < 10080 ? `${Math.floor(age / 1440)}d`
        : new Intl.DateTimeFormat(shownLocale(), { month: "short", day: "numeric" }).format(createdAt);
}

function syncChildren(container: HTMLElement, nodes: readonly HTMLElement[]): void {
    const retained = new Set(nodes);
    for (const child of Array.from(container.children)) {
        if (child instanceof HTMLElement && !retained.has(child)) child.remove();
    }
    nodes.forEach((node, index) => {
        const current = container.children[index];
        if (current !== node) container.insertBefore(node, current ?? null);
    });
}

function syncRowUnread(element: HTMLElement, unread: boolean): void {
    element.dataset.unread = String(unread);
    const existing = element.querySelector(".inbox-unread");
    if (unread && existing === null) {
        const dot = el("span", "inbox-unread");
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "Unread");
        element.append(dot);
    } else if (!unread && existing !== null) {
        existing.remove();
    }
}

function populateNotificationRow(element: HTMLElement, item: NotificationItem, baseUrl: string, timeText: string): HTMLElement {
    const episode = item.type === "episode.available";
    const title = episode ? item.seriesTitle || "New episode" : item.type === "request.fulfilled" ? "Request fulfilled"
        : item.type === "webhook.auto_disabled" ? "Webhook disabled" : "Notification";
    element.dataset.unread = String(item.readAt === undefined);
    const tag = item.seasonNumber !== undefined && item.episodeNumber !== undefined ? `S${item.seasonNumber}E${item.episodeNumber}` : undefined;
    const subtitle = episode ? [tag, item.episodeTitle].filter(Boolean).join(" • ") : item.episodeTitle ?? item.seriesTitle;
    const copy = el("span", "inbox-copy");
    copy.append(el("strong", "", title));
    if (subtitle) copy.append(el("span", "", subtitle));
    element.replaceChildren();
    if (episode) element.append(artwork("inbox-poster", item.posterUrl, baseUrl, defaultArtwork("tv"), item.posterThumbhash));
    const timeEl = el("span", "inbox-time", timeText);
    element.append(copy, timeEl);
    if (item.readAt === undefined) {
        const dot = el("span", "inbox-unread");
        dot.setAttribute("role", "img");
        dot.setAttribute("aria-label", "Unread");
        element.append(dot);
    }
    return timeEl;
}

function notificationRow(item: NotificationItem, baseUrl: string, timeText: string, select: () => void): { readonly row: FocusItem; readonly timeEl: HTMLElement } {
    const row = actionButton(item.id, "", select);
    row.element.classList.add("inbox-row");
    const timeEl = populateNotificationRow(row.element, item, baseUrl, timeText);
    return { row, timeEl };
}
