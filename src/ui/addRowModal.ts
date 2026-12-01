// silo-apple b4da090b TVHomeCustomizeOverlay.swift `TVAddRowModal`: a full-screen page with Done, the editor's save error,
// the three source tabs and the chosen source's cards, each adding its row once. AGPL-3.0-or-later.

import { translate } from "../i18n/translate.ts";
import type { AddRowCatalog, CollectionCard, RecipeCard } from "./addRowCatalog.ts";
import type { FocusItem, FocusTarget, Zone } from "./browseFocus.ts";
import { actionButton, artwork, surfaceArtwork, zoneNode } from "./browseViews.ts";
import { ADD_ROW_SOURCES, type AddRowEntry, type AddRowFocus, type AddRowSource } from "./rowsEditorState.ts";
import { el, loadingSpinner } from "./screen.ts";

export interface AddRowViewOptions {
    readonly source: AddRowSource;
    /** Undefined while the first read is out. */
    readonly catalog: AddRowCatalog | undefined;
    readonly saveError: string | undefined;
    readonly baseUrl: string;
    readonly isAdded: (entry: AddRowEntry) => boolean;
    readonly add: (entry: AddRowEntry) => void;
    readonly chooseSource: (source: AddRowSource) => void;
    readonly retry: () => void;
    readonly done: () => void;
    readonly symbol: (path: string, className: string) => SVGSVGElement;
}

const DONE_ZONE = "add-row-done";
const SOURCES_ZONE = "add-row-sources";
const ENTRIES_ZONE = "add-row-entries";
const RETRY_ZONE = "add-row-retry";
/** `GridItem(.adaptive(minimum: 420), spacing: 24)` across Apple's 1760 pt content width. */
const COLUMNS = 4;
const SOURCE_TITLES = { recipes: "home.addRow.sectionRows", personal: "home.addRow.sectionYourCollections", server: "home.addRow.sectionServerCollections" } as const;
const PLUS = "M12 2A10 10 0 1 0 12 22 10 10 0 1 0 12 2ZM12 7V17M7 12H17";
const ADDED = "M12 2A10 10 0 1 0 12 22 10 10 0 1 0 12 2ZM7.5 12.5 10.5 15.5 16.5 9";
const ROW_SYMBOL = "M4 5H20V9H4ZM4 11H20V15H4ZM4 17H20V21H4Z";
const STACK = "M6 4H18V16H6ZM3 8V19H15";
const WARNING = "M12 3 22 20H2ZM12 10V14M12 17V17.5";

export function addRowView(options: AddRowViewOptions): { readonly content: HTMLElement; readonly zones: Zone[] } {
    const modal = el("section", "rows-editor-add");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("aria-label", translate("home.customize.addRow"));

    const done = actionButton("add-row-done", translate("common.done"), options.done);
    done.element.classList.add("rows-editor-add-done");
    const header = el("div", "rows-editor-add-header");
    header.append(el("h1", "rows-editor-add-title", translate("home.customize.addRow")), zoneNode("rows-editor-add-actions", [done]));
    modal.appendChild(header);
    if (options.saveError !== undefined) {
        const error = el("div", "rows-editor-error");
        error.setAttribute("role", "alert");
        error.append(options.symbol(WARNING, "rows-editor-error-icon"), el("span", "", options.saveError));
        modal.appendChild(error);
    }

    const tabs = ADD_ROW_SOURCES.map(source => {
        const tab = actionButton(source, translate(SOURCE_TITLES[source]), () => options.chooseSource(source));
        tab.element.classList.add("rows-editor-add-tab");
        tab.element.setAttribute("aria-pressed", String(source === options.source));
        return tab;
    });
    modal.appendChild(zoneNode("rows-editor-add-tabs", tabs));

    const scroll = el("div", "rows-editor-add-scroll");
    scroll.dataset.scrollKey = "rows-editor-add";
    modal.appendChild(scroll);
    const groups = entryGroups(options, scroll);
    const zones: Zone[] = [
        { id: DONE_ZONE, layout: "row", items: [done], down: SOURCES_ZONE },
        { id: SOURCES_ZONE, layout: "row", items: tabs, up: DONE_ZONE, ...(groups[0] === undefined ? {} : { down: groups[0].id }) },
        ...groups.map((group, index): Zone => {
            const below = groups[index + 1];
            return { id: group.id, layout: group.layout, columns: COLUMNS, items: group.items, up: groups[index - 1]?.id ?? SOURCES_ZONE, ...(below === undefined ? {} : { down: below.id }) };
        }),
    ];
    return { content: modal, zones };
}

/** Where an Add Row focus target lives among the modal's zones. */
export function addRowTarget(focus: AddRowFocus, zones: readonly Zone[]): FocusTarget | undefined {
    if (focus.zone === "sources") return { zone: SOURCES_ZONE, key: focus.key };
    const zone = zones.find(candidate => candidate.items.some(item => item.key === focus.key));
    return zone === undefined ? undefined : { zone: zone.id, key: focus.key };
}

function entryGroups(options: AddRowViewOptions, scroll: HTMLElement): { readonly id: string; readonly layout: "row" | "grid"; readonly items: FocusItem[] }[] {
    const catalog = options.catalog;
    if (catalog === undefined) {
        scroll.appendChild(status(translate("common.loading"), true));
        return [];
    }
    if (options.source === "recipes") {
        return catalog.recipes.map((group, index) => {
            const items = group.cards.map(card => recipeCard(options, card));
            const section = el("div", "rows-editor-add-group");
            section.append(el("h3", "rows-editor-add-group-title", group.title), zoneNode("rows-editor-add-grid", items));
            scroll.appendChild(section);
            return { id: `${ENTRIES_ZONE}-${index}`, layout: "grid" as const, items };
        });
    }
    const cards = options.source === "personal" ? catalog.personal : catalog.server;
    const error = options.source === "personal" ? catalog.personalError : catalog.serverError;
    const retry = actionButton("retry-catalog", translate("common.retry"), options.retry);
    retry.element.classList.add("rows-editor-pill");
    if (cards.length === 0) {
        if (error === undefined) {
            scroll.appendChild(status(translate("home.addRow.noCollectionsTitle"), false));
            return [];
        }
        const failed = status(error, false);
        failed.appendChild(retry.element);
        scroll.appendChild(failed);
        return [{ id: RETRY_ZONE, layout: "row", items: [retry] }];
    }
    const items = cards.map(card => collectionCard(options, card));
    if (error !== undefined) {
        // Collections that did load stay listed above the failure (`Label(error)` with Retry).
        const note = el("div", "rows-editor-add-note");
        note.append(options.symbol(WARNING, "rows-editor-error-icon"), el("span", "", error), retry.element);
        scroll.appendChild(note);
    }
    scroll.appendChild(zoneNode("rows-editor-add-grid", items));
    const grid = { id: ENTRIES_ZONE, layout: "grid" as const, items };
    return error === undefined ? [grid] : [{ id: RETRY_ZONE, layout: "row", items: [retry] }, grid];
}

function recipeCard(options: AddRowViewOptions, card: RecipeCard): FocusItem {
    const added = options.isAdded(card.entry);
    const item = actionButton(card.entry.key, card.entry.title, () => options.add(card.entry));
    const tile = el("span", "rows-editor-add-symbol");
    tile.appendChild(options.symbol(ROW_SYMBOL, "rows-editor-add-symbol-icon"));
    return cardBody(options, item, tile, card.entry.title, card.description === "" ? undefined : card.description, added);
}

function collectionCard(options: AddRowViewOptions, card: CollectionCard): FocusItem {
    const added = options.isAdded(card.entry);
    const item = actionButton(card.entry.key, card.entry.title, () => options.add(card.entry));
    const poster = card.posterUrl === ""
        ? el("span", "rows-editor-add-poster is-empty")
        : artwork("rows-editor-add-poster", card.posterUrl, options.baseUrl, surfaceArtwork("film"), card.posterThumbhash);
    if (card.posterUrl === "") poster.appendChild(options.symbol(STACK, "rows-editor-add-symbol-icon"));
    return cardBody(options, item, poster, card.entry.title, card.subtitle, added);
}

function cardBody(options: AddRowViewOptions, item: FocusItem, leading: HTMLElement, title: string, subtitle: string | undefined, added: boolean): FocusItem {
    const card = item.element;
    card.classList.add("rows-editor-add-card");
    if (added) card.classList.add("is-added");
    const copy = el("span", "rows-editor-add-copy");
    copy.appendChild(el("span", "rows-editor-add-card-title", title));
    if (subtitle !== undefined) copy.appendChild(el("span", "rows-editor-add-card-subtitle", subtitle));
    card.replaceChildren(leading, copy, options.symbol(added ? ADDED : PLUS, "rows-editor-add-mark"));
    card.setAttribute("aria-label", [title, subtitle].filter(text => text !== undefined).join(", "));
    card.setAttribute("aria-pressed", String(added));
    return item;
}

function status(text: string, loading: boolean): HTMLElement {
    const node = el("div", "rows-editor-add-status");
    node.setAttribute("role", loading ? "status" : "note");
    if (loading) node.appendChild(loadingSpinner());
    node.appendChild(el("p", "", text));
    return node;
}
