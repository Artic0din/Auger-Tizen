import assert from "node:assert/strict";
import { test } from "node:test";
import { operations } from "../../src/api/operations.ts";
import { decodeCatalogItemCollections } from "../../src/contracts/v2/catalog.ts";
import { decodeCatalogSearchCapabilities } from "../../src/contracts/v2/discovery.ts";
import { WireError } from "../../src/contracts/v2/wire.ts";
import { itemCollectionsRowContent } from "../../src/ui/itemCollectionsRow.ts";
import { fixture } from "./support/fakeSilo.ts";

test("listCatalogItemCollections reads the title's collections at the Details poster size", () => {
    const spec = operations.listCatalogItemCollections("movie:heat-1995");
    assert.equal(spec.method, "GET");
    assert.equal(spec.path, "/catalog/items/movie%3Aheat-1995/collections?image_size=medium");
    assert.equal(operations.listCatalogItemCollections("movie:heat-1995", "12").path, "/catalog/items/movie%3Aheat-1995/collections?image_size=medium&library_id=12");
    assert.equal(spec.retry, "safe");
    assert.equal(decodeCatalogSearchCapabilities({ revision: "1", state: "available", allowed: true, item_collections: true }).itemCollections, true);
    assert.equal(decodeCatalogSearchCapabilities({ revision: "1", state: "available", allowed: true }).itemCollections, undefined);
});

test("several collections decode in server order and draw an Also in row", () => {
    const read = decodeCatalogItemCollections(fixture("list_catalog_item_collections_ok"));
    assert.deepEqual(read.cards.map(card => [card.source, card.id, card.libraryId, card.creatorProfileId]), [["library", "01J9Z8C3W4R5T6Y7U8I9O0P1Q2", "1", undefined], ["user", "c1", undefined, "p-owner"]]);
    assert.deepEqual(read.preview, []);
    assert.deepEqual(itemCollectionsRowContent(read), { kind: "collections", cards: read.cards });
});

test("one collection with titles draws them under its name, at most six", () => {
    const read = decodeCatalogItemCollections(fixture("list_catalog_item_collections_single_preview"));
    assert.deepEqual(read.preview.map(card => card.id), ["movie:harbor-lights-2019"]);
    assert.deepEqual(itemCollectionsRowContent(read), { kind: "titles", collection: read.cards[0], items: read.preview });
    const many = { ...read, preview: Array.from({ length: 8 }, (_, index) => ({ ...read.preview[0]!, id: `movie:${index}` })) };
    const content = itemCollectionsRowContent(many);
    assert.equal(content?.kind === "titles" ? content.items.length : 0, 6);
    assert.deepEqual(itemCollectionsRowContent({ ...read, preview: [] }), { kind: "collections", cards: read.cards });
});

test("no collection draws no row, and a card or title the app cannot open drops out alone", () => {
    assert.equal(itemCollectionsRowContent(undefined), undefined);
    assert.equal(itemCollectionsRowContent(decodeCatalogItemCollections({ items: [], preview_items: [] })), undefined);
    const read = decodeCatalogItemCollections({
        items: [{ id: "x", source: "library", title: "No library", item_count: 1 }, { id: "c1", source: "user", title: "Favorites", item_count: 2 }],
        preview_items: [{ title: "No id", type: "movie" }, { content_id: "movie:a", type: "movie", title: "A" }],
    });
    assert.deepEqual(read.cards.map(card => card.id), ["c1"]);
    assert.deepEqual(read.preview.map(card => card.id), ["movie:a"]);
    assert.throws(() => decodeCatalogItemCollections({ preview_items: [] }), WireError);
});

test("absent or null previews are empty, and a malformed one fails the read as Apple's decoder does", () => {
    const items = [{ id: "c1", source: "user", title: "Favorites", item_count: 2 }];
    assert.deepEqual(decodeCatalogItemCollections({ items }).preview, []);
    assert.deepEqual(decodeCatalogItemCollections({ items, preview_items: null }).preview, []);
    assert.throws(() => decodeCatalogItemCollections({ items, preview_items: "movie:a" }), WireError);
});
