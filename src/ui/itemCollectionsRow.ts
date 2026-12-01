// The collections holding a movie or series, on its Details page.
// Apple: TVItemCollectionsRow.swift, ItemCollectionsRowContent (ItemCollectionsModels.swift).

import { operations } from "../api/operations.ts";
import type { Card, CatalogItemCollections, SectionCollectionCard } from "../contracts/v2/catalog.ts";
import { translate } from "../i18n/translate.ts";
import type { NativeSession } from "../session/session.ts";
import type { FocusItem, Zone } from "./browseFocus.ts";
import { cardItem, exploreAllCard, type ViewContext } from "./browseViews.ts";
import { BOX_SET_ROW_CARD_WIDTH } from "./boxSetRow.ts";
import { collectionRowCards } from "./collectionCards.ts";
import { el } from "./screen.ts";
import { TitleRowRead } from "./titleRowRead.ts";

/** At most this many of the one collection's titles; the server sends up to six. */
export const ITEM_COLLECTION_MAX_TITLES = 6;

/** What the row shows: the only collection's other titles under its name, or "Also in" with a card per collection. */
export type ItemCollectionsRowContent =
    | { readonly kind: "titles"; readonly collection: SectionCollectionCard; readonly items: readonly Card[] }
    | { readonly kind: "collections"; readonly cards: readonly SectionCollectionCard[] };

/** Undefined draws no row: nothing read yet, or no collection holds the title. */
export function itemCollectionsRowContent(read: CatalogItemCollections | undefined): ItemCollectionsRowContent | undefined {
    const first = read?.cards[0];
    if (read === undefined || first === undefined) return undefined;
    if (read.cards.length === 1 && read.preview.length > 0) return { kind: "titles", collection: first, items: read.preview.slice(0, ITEM_COLLECTION_MAX_TITLES) };
    return { kind: "collections", cards: read.cards };
}

/** Loads the collections holding one movie or series beside its page. */
export class ItemCollectionsRowState extends TitleRowRead<CatalogItemCollections> {
    /** Opens a collection. The browse owner sets this; the row does not push routes itself. */
    open: (card: SectionCollectionCard) => void = () => undefined;

    constructor(session: NativeSession, contentId: string, supported: () => Promise<boolean>, changed: () => void) {
        super(session, () => operations.listCatalogItemCollections(contentId), supported, changed);
    }
}

export function itemCollectionsRow(row: ItemCollectionsRowState, context: ViewContext): { readonly content: HTMLElement[]; readonly zone: Zone } | undefined {
    const content = itemCollectionsRowContent(row.value);
    if (content === undefined) return undefined;
    // TVMediaCard.artworkSize: the Details poster rails' 220 times the card-size scale, here and in browse.css.
    const posterWidth = BOX_SET_ROW_CARD_WIDTH * (context.posterScale?.() ?? 1);
    let title: string;
    let items: FocusItem[];
    if (content.kind === "titles") {
        title = content.collection.title;
        // Unscoped, as the collection's page opens them: a collection's titles can live in other libraries.
        items = content.items.flatMap(card => cardItem(card, { ...context, posterWidth }) ?? []);
        items.push(exploreAllCard(title, "item-collections-explore", false, () => row.open(content.collection)));
    } else {
        title = translate("detail.alsoIn");
        // No hero preview: Details has no Skyline hero to drive.
        items = collectionRowCards({ collections: content.cards }, title, { context: { ...context, preview: () => undefined }, openCollection: card => row.open(card) });
    }
    const first = items[0];
    if (first === undefined) return undefined;
    const node = el("div", "browse-row box-set-row item-collections-row");
    node.setAttribute("data-detail-section", "collections");
    for (const item of items) node.appendChild(item.element);
    return {
        content: [el("h2", "browse-section-title", title), node],
        // One focus section entered on the card last left while it is still shown, else the first.
        zone: { id: "item-collections", layout: "row", items, restoreEntry: first.key },
    };
}
