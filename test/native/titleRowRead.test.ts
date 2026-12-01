import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../../src/api/errors.ts";
import { decodeCatalogBoxSetDetail } from "../../src/contracts/v2/boxSets.ts";
import { decodeCatalogItemCollections } from "../../src/contracts/v2/catalog.ts";
import { decodeCatalogSearchCapabilities, type CatalogSearchCapabilities } from "../../src/contracts/v2/discovery.ts";
import type { NativeSession } from "../../src/session/session.ts";
import { BoxSetRowState } from "../../src/ui/boxSetRow.ts";
import { ItemCollectionsRowState } from "../../src/ui/itemCollectionsRow.ts";
import { titlePageCapabilities, type TitleRowRead } from "../../src/ui/titleRowRead.ts";
import { fixture } from "./support/fakeSilo.ts";

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve));
const capabilities = (boxSets: boolean, itemCollections = boxSets): CatalogSearchCapabilities => decodeCatalogSearchCapabilities({ revision: "1", state: "available", allowed: true, box_sets: boxSets, item_collections: itemCollections });
type Supported = ConstructorParameters<typeof BoxSetRowState>[3];
const notFound = (): ApiError => new ApiError({ kind: "http", status: 404, retryAfterSeconds: undefined });

function heldCapabilities(): { readonly cache: ReturnType<typeof titlePageCapabilities>; readonly reads: Array<{ readonly answer: (on: boolean) => void; readonly fail: () => void }> } {
    const reads: Array<{ readonly answer: (on: boolean) => void; readonly fail: () => void }> = [];
    const cache = titlePageCapabilities(() => new Promise((resolve, reject) => {
        reads.push({ answer: on => resolve(capabilities(on)), fail: () => reject(new ApiError({ kind: "network" })) });
    }));
    return { cache, reads };
}

for (const [details, search] of [[true, false], [false, true]] as const) {
    test(`a Details capability read still out keeps Search's newer ${search ? "on" : "off"} answer when it lands`, async () => {
        const { cache, reads } = heldCapabilities();
        const waiting = cache.supports("boxSets");
        cache.seed(capabilities(search));
        reads[0]?.answer(details);
        assert.equal(await waiting, search ? "on" : "off", "the caller waiting on the older read gets Search's answer");
        assert.equal(await cache.supports("itemCollections"), search ? "on" : "off", "Search's answer is kept");
        assert.equal(reads.length, 1);
    });
}

test("an older Details capability read that fails hands its callers Search's newer answer", async () => {
    const { cache, reads } = heldCapabilities();
    const waiting = cache.supports("boxSets");
    cache.seed(capabilities(true));
    reads[0]?.fail();
    assert.equal(await waiting, "on");
    assert.equal(await cache.supports("boxSets"), "on");
    assert.equal(reads.length, 1);
});

test("each row reads its own capability flag", async () => {
    const cache = titlePageCapabilities(async () => capabilities(true, false));
    assert.deepEqual([await cache.supports("boxSets"), await cache.supports("itemCollections")], ["on", "off"]);
    cache.seed(capabilities(false, true));
    assert.deepEqual([await cache.supports("boxSets"), await cache.supports("itemCollections")], ["off", "on"]);
});

function rowRules<T>(name: string, make: (session: NativeSession, supported: Supported, changed: () => void) => TitleRowRead<T>, shown: T): void {
    const feature = name === "box set" ? "boxSets" : "itemCollections";
    const setup = (supported: Supported, restored: boolean) => {
        let reply: () => Promise<unknown> = () => new Promise(() => undefined);
        let calls = 0;
        let changes = 0;
        const session = { call: () => { calls += 1; return reply(); } } as unknown as NativeSession;
        const row = make(session, supported, () => { changes += 1; });
        if (restored) {
            const previous = make(session, supported, () => undefined);
            previous.value = shown;
            row.restore(previous);
        }
        return { row, calls: () => calls, changes: () => changes, reply: (next: () => Promise<unknown>) => { reply = next; } };
    };

    test(`a restored ${name} row is cleared and repainted when the capability is confirmed off, and nothing is read`, async () => {
        const page = setup(async () => "off", true);
        page.row.start();
        await settle();
        assert.equal(page.row.value, undefined);
        assert.equal(page.changes(), 1);
        assert.equal(page.calls(), 0);
        const empty = setup(async () => "off", false);
        empty.row.start();
        await settle();
        assert.equal(empty.changes(), 0, "a row with nothing to clear is not repainted");
    });

    test(`a restored ${name} row is kept when the capability read fails, and the next start reads it again`, async () => {
        const { cache, reads } = heldCapabilities();
        const page = setup(() => cache.supports(feature), true);
        page.row.start();
        await settle();
        reads[0]?.fail();
        await settle();
        assert.equal(page.row.value, shown);
        assert.equal(page.changes(), 0);
        assert.equal(page.calls(), 0);
        page.row.start();
        await settle();
        assert.equal(reads.length, 2, "a failed capability read is tried again");
    });

    for (const [details, search] of [[true, false], [false, true]] as const) {
        test(`a ${name} row waiting on an older capability read follows Search's newer ${search ? "on" : "off"} answer`, async () => {
            const { cache, reads } = heldCapabilities();
            const page = setup(() => cache.supports(feature), true);
            page.row.start();
            await settle();
            cache.seed(capabilities(search));
            reads[0]?.answer(details);
            await settle();
            assert.equal(page.calls(), search ? 1 : 0);
            assert.equal(page.row.value, search ? shown : undefined);
        });
    }

    test(`a ${name} row shown before Search opens follows Search's newer off answer on Back`, async () => {
        const { cache, reads } = heldCapabilities();
        const page = setup(() => cache.supports(feature), false);
        const answers: Array<(value: T) => void> = [];
        page.reply(() => new Promise<unknown>(resolve => { answers.push(resolve); }));
        page.row.start();
        await settle();
        reads[0]?.answer(true);
        await settle();
        answers[0]?.(shown);
        await settle();
        assert.equal(page.row.value, shown);
        page.row.start();
        await settle();
        // Opening Search stops the rows before Search can seed an answer.
        page.row.stop();
        cache.seed(capabilities(false));
        answers[1]?.(shown);
        await settle();
        assert.equal(page.changes(), 1, "the read that opening Search cancelled changes nothing");
        page.row.start();
        await settle();
        assert.equal(page.row.value, undefined);
        assert.equal(page.changes(), 2);
        assert.equal(page.calls(), 2, "no row read is sent once the capability is off");
    });

    test(`with the capability on, a failed ${name} reread keeps the row and a 404 removes it`, async () => {
        const page = setup(async () => "on", true);
        page.reply(() => Promise.reject(new ApiError({ kind: "network" })));
        page.row.start();
        await settle();
        assert.equal(page.row.value, shown);
        assert.equal(page.changes(), 0);
        page.reply(() => Promise.reject(notFound()));
        page.row.start();
        await settle();
        assert.equal(page.calls(), 2);
        assert.equal(page.row.value, undefined);
        assert.equal(page.changes(), 1);
    });
}

const boxSet = decodeCatalogBoxSetDetail({
    id: "1241", library_id: "1", title: "Harry Potter Collection", movie_count: 1, played_count: 0, first_year: 2001, last_year: 2001,
    items: [{ content_id: "movie:m0001", type: "movie", title: "Philosopher's Stone", year: 2001 }],
});
rowRules("box set", (session, supported, changed) => new BoxSetRowState(session, "movie:m0001", undefined, supported, changed), boxSet);
rowRules("collections", (session, supported, changed) => new ItemCollectionsRowState(session, "movie:m0001", undefined, supported, changed), decodeCatalogItemCollections(fixture("list_catalog_item_collections_ok")));
