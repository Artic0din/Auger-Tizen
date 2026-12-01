// silo-apple b4da090b TVHomeCustomizeOverlay.swift: TVHomeCustomizeOverlay, TVArrangeRowCard and
// TVHomeSectionsSettingsSheet, without Add Row and Home Options (#1014). AGPL-3.0-or-later.

import { profileSectionOperations } from "../api/profileSectionOperations.ts";
import type { RequestSpec } from "../api/http.ts";
import type { HomeSection } from "../contracts/v2/catalog.ts";
import { displayTitle, type ProfileSectionSetting, type ProfileSectionsScope } from "../contracts/v2/profileSections.ts";
import { groupedCount } from "../i18n/format.ts";
import { serverText, translate } from "../i18n/translate.ts";
import type { NativeSession } from "../session/session.ts";
import { FocusHost, type FocusItem, type FocusTarget } from "./browseFocus.ts";
import { actionButton, artwork, sectionTitle, surfaceArtwork, zoneNode } from "./browseViews.ts";
import { artworkMark } from "./defaultArtwork.ts";
import { blurEpisodeStill, hidesCardImage, type EpisodeSpoilerSettings } from "./episodeSpoilers.ts";
import { errorMessage, errorState, writeMayHaveApplied } from "./errorState.ts";
import { remoteKey } from "./keys.ts";
import { el, loadingSpinner } from "./screen.ts";
import {
    footerActions, hiddenRows, initialEditorState, nextSave, reduceEditor, rowOptions, visibleRows,
    type EditorAction, type EditorFocus, type FooterAction, type PendingSave, type RowOption, type RowsEditorState,
} from "./rowsEditorState.ts";

/** A page whose rows Settings › General customizes; `name` titles a library page. */
export interface RowsEditorPage {
    readonly scope: ProfileSectionsScope;
    readonly name?: string | undefined;
}

export interface RowsEditorOptions {
    readonly page: RowsEditorPage;
    /** The page's rows as last loaded, so row cards show artwork at once (`cachedSections`). Never read for this. */
    readonly sections: readonly HomeSection[];
    readonly baseUrl: string;
    readonly spoilers: EpisodeSpoilerSettings;
    /** After saves settle; `changed` asks the page to reload its rows. */
    readonly close: (changed: boolean) => void;
    readonly newId?: () => string;
}

const ROWS = "rows-editor-rows";
const FOOTER = "rows-editor-footer";
const OPTIONS = "rows-editor-options";
const FILMSTRIP_POSTERS = 4;
const OPTION_LABELS = { "toggle-visibility": "", "move-top": "home.customize.moveToTop", "move-bottom": "home.customize.moveToBottom", delete: "home.customize.deleteRow" } as const;
const OPTION_ICONS = { "move-top": "M5 3H19M12 21V8M6 14 12 8 18 14", "move-bottom": "M5 21H19M12 3V16M6 10 12 16 18 10", delete: "M4 6H20M9 6V3H15V6M6 6 7 21H17L18 6M10 10V17M14 10V17" } as const;
const EYE = "M2 12C5 6 9 4 12 4S19 6 22 12C19 18 15 20 12 20S5 18 2 12ZM12 9A3 3 0 1 0 12 15 3 3 0 1 0 12 9Z";
const EYE_SLASH = `${EYE}M3 3 21 21`;
const HANDLE = "M4 7H20M4 12H20M4 17H20";

export function mountRowsEditor(root: HTMLElement, session: NativeSession, options: RowsEditorOptions): { destroy(): void } {
    const container = el("section", "browse rows-editor");
    container.setAttribute("aria-label", pageTitle(options.page));
    root.appendChild(container);
    const host = new FocusHost(container);
    const controller = new AbortController();
    const scope = options.page.scope;
    const resolved = new Map(options.sections.map(section => [section.id, section]));
    let state = initialEditorState();
    let torn = false;

    const destroy = (): void => {
        if (torn) return;
        torn = true;
        controller.abort();
        stopAuthority();
        container.removeEventListener("keydown", onKey, true);
        host.destroy();
        container.remove();
    };
    const stopAuthority = session.onAuthorityChange(destroy);

    const call = <T>(spec: RequestSpec<T>): Promise<T> => session.call({ ...spec, profileScoped: true, signal: controller.signal });
    const load = (): void => {
        Promise.all([call(profileSectionOperations.getProfileSectionSettings(scope)), call(profileSectionOperations.listProfileSectionOverrides(scope))]).then(
            ([rows, saved]) => dispatch({ type: "loaded", rows, saved }),
            (error: unknown) => dispatch({ type: "loadFailed", message: errorMessage(errorState(error)) }),
        );
    };
    const send = (pending: PendingSave): void => {
        // A PUT is never replayed: a lost answer reads the layout again instead.
        session.call({ ...profileSectionOperations.replaceProfileSectionOverrides(pending.overrides, scope), profileScoped: true, replayAfterRefresh: false, signal: controller.signal }).then(
            () => dispatch({ type: "saveSucceeded" }),
            (error: unknown) => dispatch({ type: "saveFailed", message: errorMessage(errorState(error)), uncertain: writeMayHaveApplied(error) }),
        );
    };

    function dispatch(action: EditorAction): void {
        if (torn) return;
        const before = state;
        state = reduceEditor(state, action);
        if (state.closed) {
            destroy();
            options.close(state.changed);
            return;
        }
        if (state.phase.kind === "loading" && before.phase.kind !== "loading") load();
        const pending = nextSave(state, options.newId);
        if (pending !== undefined) {
            state = reduceEditor(state, { type: "saveStarted", save: pending });
            send(pending);
        }
        render(before);
    }

    // The list and the footer are one composite control: this handler alone moves through them. Row Options take their own keys.
    const onKey = (event: KeyboardEvent): void => {
        if (state.options !== undefined) return;
        const key = remoteKey(event);
        if (key === "up" || key === "down" || key === "left" || key === "right") {
            event.preventDefault();
            dispatch({ type: "move", direction: key });
        } else if (key === "play_pause" || key === "play" || key === "pause") {
            event.preventDefault();
            dispatch({ type: "playPause" });
        }
    };
    container.addEventListener("keydown", onKey, true);

    const titleOf = (row: ProfileSectionSetting): string => {
        const section = resolved.get(row.id);
        const shown = section === undefined ? "" : sectionTitle(section).trim();
        return shown !== "" ? shown : serverText(displayTitle(row), row.titleKey, row.titleArgs);
    };

    function render(before?: RowsEditorState): void {
        const rows = rowItems();
        const actions = footerActions(state).map(footerButton);
        const page = el("div", "rows-editor-page");
        if (state.grab !== undefined) page.classList.add("is-grabbing");
        page.append(banner(), ...errors(), body(rows), zoneNode("rows-editor-footer", actions));
        const back = (): void => dispatch({ type: "back" });
        const optionsFor = state.options;
        if (optionsFor === undefined) {
            const focus = target(state.focus);
            host.show({ name: "rows-editor", content: [page], zones: [
                { id: ROWS, layout: "column", items: rows },
                { id: FOOTER, layout: "row", items: actions },
            ], focus, back }, focus);
            return;
        }
        // Row Options take focus while open and the page behind takes no keys (`compositeContent.disabled(isOverlayOpen)`).
        page.inert = true;
        page.setAttribute("aria-hidden", "true");
        page.querySelectorAll("[data-focus]").forEach(node => node.removeAttribute("data-focus"));
        const { panel, items } = optionsPanel(optionsFor);
        const first = items.find(item => item.element.getAttribute("aria-disabled") !== "true") ?? items[0];
        const opening = before?.options !== optionsFor && first !== undefined ? { zone: OPTIONS, key: first.key } : undefined;
        const scrim = el("div", "rows-editor-scrim");
        scrim.appendChild(panel);
        host.show({ name: "rows-editor", content: [page, scrim], zones: [
            { id: OPTIONS, layout: "column", up: OPTIONS, down: OPTIONS, skipDisabled: true, items },
        ], focus: opening, back }, opening);
    }

    function banner(): HTMLElement {
        const grabbed = state.grab === undefined ? undefined : state.rows.find(row => row.id === state.grab?.id);
        const node = el("div", "rows-editor-banner");
        if (grabbed !== undefined) node.classList.add("is-moving");
        const copy = el("div", "rows-editor-banner-copy");
        copy.append(
            el("h1", "rows-editor-title", grabbed === undefined ? pageTitle(options.page) : translate("home.customize.a11yReorderRow", { row: titleOf(grabbed) })),
            el("p", "rows-editor-subtitle", translate(grabbed === undefined ? "home.customize.tvSubtitle" : "home.customize.tvMovingSubtitle")),
        );
        node.append(symbol(grabbed === undefined ? HANDLE : "M12 3V21M8 7 12 3 16 7M8 17 12 21 16 17", "rows-editor-banner-icon"), copy);
        if (state.inFlight !== undefined) {
            const saving = el("div", "rows-editor-saving");
            saving.setAttribute("role", "status");
            saving.append(loadingSpinner(), el("span", "", translate("settings.saving")));
            node.appendChild(saving);
        }
        return node;
    }

    function errors(): HTMLElement[] {
        if (state.saveError === undefined || state.phase.kind === "failed") return [];
        const node = el("div", "rows-editor-error");
        node.setAttribute("role", "alert");
        node.append(symbol("M12 3 22 20H2ZM12 10V14M12 17V17.5", "rows-editor-error-icon"), el("span", "", state.saveError));
        return [node];
    }

    function body(items: readonly FocusItem[]): HTMLElement {
        const phase = state.phase;
        if (phase.kind === "loading") {
            const node = el("div", "rows-editor-status");
            node.setAttribute("role", "status");
            node.append(loadingSpinner(), el("p", "", translate("common.loading")));
            return node;
        }
        if (phase.kind === "failed") {
            const node = el("div", "rows-editor-status rows-editor-failed");
            node.setAttribute("role", "alert");
            node.append(symbol("M12 3 22 20H2ZM12 10V14M12 17V17.5", "rows-editor-failed-icon"), el("p", "", phase.message));
            return node;
        }
        const list = el("div", "rows-editor-list");
        list.dataset.scrollKey = "rows-editor-list";
        const hidden = hiddenRows(state);
        const visibleCount = visibleRows(state).length;
        for (const item of items.slice(0, visibleCount)) list.appendChild(item.element);
        if (state.hiddenExpanded && hidden.length > 0) {
            const header = el("div", "rows-editor-hidden-header");
            header.append(symbol(EYE_SLASH, "rows-editor-hidden-icon"), el("span", "", hiddenRowsLabel(hidden.length)));
            list.appendChild(header);
            for (const item of items.slice(visibleCount)) list.appendChild(item.element);
        }
        return list;
    }

    function rowItems(): FocusItem[] {
        const visible = visibleRows(state);
        const rows = state.phase.kind !== "ready" ? [] : [...visible, ...(state.hiddenExpanded ? hiddenRows(state) : [])];
        return rows.map(row => rowCard(row, row.hidden ? undefined : visible.indexOf(row), visible.length));
    }

    function rowCard(row: ProfileSectionSetting, index: number | undefined, total: number): FocusItem {
        const grabbed = state.grab?.id === row.id;
        const title = titleOf(row);
        const item = actionButton(row.id, title, () => dispatch({ type: "select", target: { zone: "rows", key: row.id } }));
        const card = item.element;
        card.classList.add("rows-editor-row");
        if (grabbed) card.classList.add("is-grabbed");
        if (row.hidden) card.classList.add("is-hidden");
        const handle = el("span", "rows-editor-handle");
        if (grabbed) {
            handle.append(
                symbol("M6 15 12 9 18 15", (index ?? 0) > 0 ? "rows-editor-chevron" : "rows-editor-chevron is-end"),
                symbol("M6 9 12 15 18 9", (index ?? 0) + 1 < total ? "rows-editor-chevron" : "rows-editor-chevron is-end"),
            );
        } else {
            handle.append(symbol(row.hidden ? EYE_SLASH : HANDLE, "rows-editor-handle-icon"));
        }
        const copy = el("span", "rows-editor-row-copy");
        const badge = el("span", row.isCustom ? "rows-editor-badge is-custom" : "rows-editor-badge", translate(row.isCustom ? "home.customize.badgeYours" : "account.server"));
        copy.append(el("span", "rows-editor-row-title", title), badge);
        const count = itemCount(row);
        if (count !== undefined) copy.appendChild(el("span", "rows-editor-row-count", count));
        const cue = el("span", "rows-editor-cue");
        if (grabbed) cue.appendChild(symbol("M12 3V21M8 7 12 3 16 7M8 17 12 21 16 17", "rows-editor-move-icon"));
        else if (row.hidden) cue.appendChild(el("span", "rows-editor-show", translate("home.customize.showRow")));
        cue.appendChild(symbol(row.hidden ? EYE_SLASH : EYE, "rows-editor-eye"));
        card.replaceChildren(handle, filmstrip(row), copy, cue);
        const label = [title, ...(index === undefined ? [translate("home.customize.showRow")] : [`${index + 1}/${total}`]), badge.textContent ?? "", ...(count === undefined ? [] : [count])];
        card.setAttribute("aria-label", label.join(", "));
        return item;
    }

    function filmstrip(row: ProfileSectionSetting): HTMLElement {
        const strip = el("span", "rows-editor-filmstrip");
        const section = resolved.get(row.id);
        const posters = section === undefined ? [] : section.collections !== undefined && section.collections.length > 0
            ? section.collections.slice(0, FILMSTRIP_POSTERS).flatMap(collection => collection.posterUrl ? [{ url: collection.posterUrl, thumbhash: collection.posterThumbhash, hides: false }] : [])
            : section.items.slice(0, FILMSTRIP_POSTERS).flatMap(card => {
                const url = card.posterUrl || card.backdropUrl;
                if (!url) return [];
                const hides = hidesCardImage(card, options.spoilers, !card.posterUrl);
                return [{ url, thumbhash: hides ? undefined : card.posterUrl ? card.posterThumbhash : card.backdropThumbhash, hides }];
            });
        if (posters.length === 0) {
            strip.classList.add("is-empty");
            strip.appendChild(artworkMark("film", "rows-editor-filmstrip-symbol"));
            return strip;
        }
        for (const poster of posters) {
            const art = artwork("rows-editor-poster", poster.url, options.baseUrl, surfaceArtwork("film"), poster.thumbhash);
            if (poster.hides) blurEpisodeStill(art);
            strip.appendChild(art);
        }
        return strip;
    }

    function itemCount(row: ProfileSectionSetting): string | undefined {
        const section = resolved.get(row.id);
        if (section === undefined) return undefined;
        const count = section.collections !== undefined && section.collections.length > 0 ? section.collections.length : section.totalCount ?? section.items.length;
        return count > 0 ? translate("collections.itemCount", { count, count_text: groupedCount(count) }) : undefined;
    }

    function footerButton(action: FooterAction): FocusItem {
        const label = action === "retry" ? translate("common.retry") : action === "done" ? translate("common.done") : hiddenRowsLabel(hiddenRows(state).length);
        const item = actionButton(action, label, () => dispatch({ type: "select", target: { zone: "footer", key: action } }));
        item.element.classList.add("rows-editor-pill");
        if (action === "done") item.element.classList.add("is-done");
        const path = action === "retry" ? "M20 12A8 8 0 1 1 17.7 6.3M20 4V9H15" : action === "done" ? "M5 12 10 17 19 7" : EYE_SLASH;
        item.element.replaceChildren(symbol(path, "rows-editor-pill-icon"), el("span", "", label));
        return item;
    }

    function optionsPanel(id: string): { readonly panel: HTMLElement; readonly items: FocusItem[] } {
        const row = state.rows.find(candidate => candidate.id === id);
        const title = row === undefined ? "" : titleOf(row);
        const items = rowOptions(state, id).map(({ option, enabled }) => optionButton(option, enabled, row?.hidden === true));
        // TVActionPopoverMenu, as Details' popovers draw it; Delete starts its own section.
        const panel = el("div", "skyline-selector details-track-popover details-more-popover rows-editor-options-panel");
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-modal", "true");
        panel.setAttribute("aria-label", title);
        panel.append(el("h2", "browse-section-title", title.toLocaleUpperCase()), zoneNode("details-audio-options", items));
        return { panel, items };
    }

    function optionButton(option: RowOption, enabled: boolean, hidden: boolean): FocusItem {
        const label = option === "toggle-visibility" ? translate(hidden ? "home.customize.showRow" : "home.customize.hideRow") : translate(OPTION_LABELS[option]);
        const item = actionButton(option, label, () => dispatch({ type: "chooseOption", option }));
        if (!enabled) item.element.setAttribute("aria-disabled", "true");
        if (option === "delete") item.element.classList.add("rows-editor-option-section");
        item.element.replaceChildren(symbol(option === "toggle-visibility" ? hidden ? EYE : EYE_SLASH : OPTION_ICONS[option], "details-more-icon"), el("span", "details-option-title", label));
        return item;
    }

    host.listen();
    render();
    load();
    return { destroy };
}

/** `pageTitle`: Customize Home, Customize <library>, or Customize Library without a name. */
export function pageTitle(page: RowsEditorPage): string {
    if (page.scope.kind === "home") return translate("home.customize.titleHome");
    return page.name === undefined || page.name === "" ? translate("home.customize.titleLibrary") : translate("home.customize.titleNamed", { page: page.name });
}

function hiddenRowsLabel(count: number): string {
    return translate("home.customize.hiddenRows", { count: groupedCount(count) });
}

function target(focus: EditorFocus): FocusTarget {
    return { zone: focus.zone === "rows" ? ROWS : FOOTER, key: focus.key };
}

function symbol(path: string, className: string): SVGSVGElement {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 24 24");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("fill", "none");
    icon.setAttribute("stroke", "currentColor");
    icon.setAttribute("stroke-width", "2");
    icon.setAttribute("stroke-linecap", "round");
    icon.setAttribute("stroke-linejoin", "round");
    icon.classList.add(...className.split(" "));
    const shape = document.createElementNS(icon.namespaceURI, "path");
    shape.setAttribute("d", path);
    icon.appendChild(shape);
    return icon;
}

