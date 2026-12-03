import type { CatalogItemCollections, CatalogPage, HomeSection, SectionCollectionCard } from "../contracts/v2/catalog.ts";

type Storage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };
const NO_AUDIOBOOK_LIBRARIES: ReadonlySet<string> = new Set();

function isAudiobookLibraryCollection(card: SectionCollectionCard, audiobookLibraryIds: ReadonlySet<string>): boolean {
    return card.source === "library" && card.libraryId !== undefined && audiobookLibraryIds.has(card.libraryId);
}

/**
 * `nav.show_audiobooks`: a client_local setting, off until chosen, kept per server and profile on this device
 * and never sent to the server (silo-apple AppNavPreferences). Blocked storage leaves the choice for this run.
 */
export class ShowAudiobooks {
    private readonly storage: Storage | undefined;
    private readonly key: string;
    private choice: boolean | undefined;

    constructor(storage: Storage | undefined, key: string) {
        this.storage = storage;
        this.key = key;
    }

    get value(): boolean {
        if (this.choice !== undefined) return this.choice;
        try { return this.storage?.getItem(this.key) === "true"; } catch { return false; }
    }

    set(value: boolean): void {
        this.choice = value;
        try { this.storage?.setItem(this.key, String(value)); } catch { /* The choice holds for this run. */ }
    }
}

/** A catalog page without the server's audiobook cards, for a Browse that keeps audiobooks hidden. Its total no longer counts exactly. */
export function withoutAudiobookCards<P extends CatalogPage>(page: P): P {
    const items = page.items.filter(card => card.type !== "audiobook");
    return items.length === page.items.length ? page : { ...page, items, totalExact: false };
}

/**
 * Rows without audiobook cards or audiobook-library collections. A row left empty by that is dropped;
 * a row the server sent empty stays. Stripping items adjusts `totalCount` so mixed rows do not grow a
 * false Explore all card or stale count. When `hideUnknownLibraryCollections` is true (before library
 * metadata has loaded), library-sourced collections are withheld until their library type is known.
 */
export function withoutAudiobookRows<S extends HomeSection>(
    sections: readonly S[],
    audiobookLibraryIds: ReadonlySet<string> = NO_AUDIOBOOK_LIBRARIES,
    hideUnknownLibraryCollections = false,
): S[] {
    return sections.flatMap(section => {
        const items = section.items.filter(card => card.type !== "audiobook");
        const itemsChanged = items.length !== section.items.length;
        const collections = section.collections === undefined || (!hideUnknownLibraryCollections && audiobookLibraryIds.size === 0)
            ? section.collections
            : section.collections.filter(card => !(hideUnknownLibraryCollections && card.source === "library") && !isAudiobookLibraryCollection(card, audiobookLibraryIds));
        const collectionsChanged = collections !== undefined && section.collections !== undefined && collections.length !== section.collections.length;
        if (!itemsChanged && !collectionsChanged) return [section];
        if (items.length === 0 && (collections?.length ?? 0) === 0) return [];
        const totalCount = itemsChanged
            ? (section.totalCount !== undefined && section.totalCount <= section.items.length ? items.length : undefined)
            : section.totalCount;
        return [{ ...section, items, ...(collections === undefined ? {} : { collections }), totalCount }];
    });
}

/** Movie/series Details collection rows without audiobook preview cards or audiobook-library collections. */
export function withoutAudiobookItemCollections(read: CatalogItemCollections, audiobookLibraryIds: ReadonlySet<string> = NO_AUDIOBOOK_LIBRARIES): CatalogItemCollections {
    const cards = audiobookLibraryIds.size === 0
        ? read.cards
        : read.cards.filter(card => !isAudiobookLibraryCollection(card, audiobookLibraryIds));
    const preview = read.preview.filter(card => card.type !== "audiobook");
    if (cards.length === read.cards.length && preview.length === read.preview.length) return read;
    return { ...read, cards, preview };
}
