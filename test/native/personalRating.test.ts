// The title page's own rating (silo-apple c4cbdeb4): ItemDetail.user_rating, PUT and DELETE /ratings/{item_id}, the score
// math (RatingScore), the star button's rules (TVRatingEditorTests.swift) and the page's write queue (PersonalRatingTests.swift).
import assert from "node:assert/strict";
import { test } from "node:test";
import { operations } from "../../src/api/operations.ts";
import { ratingOperations } from "../../src/api/ratingOperations.ts";
import { decodeItemDetail } from "../../src/contracts/v2/catalog.ts";
import { WireError } from "../../src/contracts/v2/wire.ts";
import { DetailsState } from "../../src/ui/detailsState.ts";
import { RatingEditor, clampScore, starFill, starsText, UNRATED_DRAFT } from "../../src/ui/ratingEditor.ts";
import { FakeDetails } from "./support/fakeDetails.ts";
import { fixture, problem } from "./support/fakeSilo.ts";
import { connected, signIn } from "./support/harness.ts";

const detail = (extra: Record<string, unknown>): ReturnType<typeof decodeItemDetail> => decodeItemDetail({ ...fixture("get_catalog_item_ok") as Record<string, unknown>, ...extra });

test("item detail reads the profile's rating as 1 to 10, and absent as unrated", () => {
    assert.equal(detail({ user_rating: 7 }).userRating, 7);
    assert.equal(detail({ user_rating: 1 }).userRating, 1);
    assert.equal(detail({ user_rating: 10 }).userRating, 10);
    assert.equal("userRating" in detail({}), false);
});

test("a rating outside 1 to 10 or not an integer is a contract break", () => {
    for (const value of [0, 11, 3.5, "7", null, true]) assert.throws(() => detail({ user_rating: value }), WireError, String(value));
});

test("3.5 stars is one PUT of {rating: 7}, removal is one DELETE, both never replayed", () => {
    const set = ratingOperations.setRating("movie:a/b", 7);
    assert.deepEqual([set.method, set.path, set.body, set.retry], ["PUT", "/ratings/movie%3Aa%2Fb", { rating: 7 }, "never"]);
    const remove = ratingOperations.deleteRating("series:1");
    assert.deepEqual([remove.method, remove.path, remove.body, remove.retry], ["DELETE", "/ratings/series%3A1", undefined, "never"]);
    assert.equal(set.decode(undefined), undefined);
});

test("steps clamp to none and five stars, and stars fill whole, half or not at all", () => {
    assert.equal(clampScore(10 + 1), 10);
    assert.equal(clampScore(0 - 1), 0);
    assert.equal(clampScore(7 + 1), 8);
    assert.deepEqual([0, 1, 2, 3, 4].map(index => starFill(7, index)), ["full", "full", "full", "half", "empty"]);
    assert.deepEqual([0, 1, 2, 3, 4].map(index => starFill(0, index)), ["empty", "empty", "empty", "empty", "empty"]);
    assert.deepEqual([0, 1, 2, 3, 4].map(index => starFill(10, index)), ["full", "full", "full", "full", "full"]);
});

test("the stars read in the shown language's digits and decimal separator", () => {
    assert.equal(starsText(8, "en-US"), "4");
    assert.equal(starsText(9, "en-US"), "4.5");
    assert.equal(starsText(9, "de-DE"), "4,5");
    assert.equal(starsText(9, "ar-u-nu-arab"), "٤٫٥");
});

// TVRatingEditorTests.swift. Hold-to-remove is off on tvOS (TVRatingActionButton.supportsHold), so its cases are not ported.
test("Select on an unrated title starts the draft at three stars and sends nothing", () => {
    const editor = new RatingEditor();
    assert.equal(editor.select(0), undefined);
    assert.equal(editor.draft, UNRATED_DRAFT);
    assert.equal(UNRATED_DRAFT, 6);
});

test("Select on a rated title starts the draft at the rating", () => {
    const editor = new RatingEditor();
    editor.select(9);
    assert.equal(editor.draft, 9);
});

test("steps move half a star and stop at both ends", () => {
    const editor = new RatingEditor();
    editor.select(9);
    editor.step("up");
    editor.step("up");
    assert.equal(editor.draft, 10);
    for (let index = 0; index < 12; index++) editor.step("down");
    assert.equal(editor.draft, 0);
});

test("steps are ignored while idle", () => {
    const editor = new RatingEditor();
    editor.step("up");
    assert.equal(editor.editing, false);
    assert.equal(editor.draft, undefined);
});

test("saving a changed draft sends it and shows Saved", () => {
    const editor = new RatingEditor();
    editor.select(6);
    editor.step("up");
    assert.deepEqual(editor.select(6), { kind: "set", score: 7 });
    assert.equal(editor.editing, false);
    assert.deepEqual(editor.message, { kind: "saved", score: 7 });
});

test("saving an unchanged draft sends nothing but still shows Saved", () => {
    const editor = new RatingEditor();
    editor.select(8);
    assert.equal(editor.select(8), undefined);
    assert.deepEqual(editor.message, { kind: "saved", score: 8 });
});

test("saving no stars removes an existing rating", () => {
    const editor = new RatingEditor();
    editor.select(1);
    editor.step("down");
    assert.deepEqual(editor.select(1), { kind: "remove" });
    assert.deepEqual(editor.message, { kind: "removed" });
});

test("saving no stars on an unrated title does nothing", () => {
    const editor = new RatingEditor();
    editor.select(0);
    for (let index = 0; index < 6; index++) editor.step("down");
    assert.equal(editor.select(0), undefined);
    assert.equal(editor.message, undefined);
    assert.equal(editor.editing, false);
});

test("Back discards the draft and is used only while editing", () => {
    const editor = new RatingEditor();
    assert.equal(editor.cancel(), false, "an idle Back must reach the page");
    editor.select(4);
    editor.step("up");
    assert.equal(editor.cancel(), true);
    assert.equal(editor.editing, false);
    assert.equal(editor.message, undefined);
    editor.select(4);
    assert.equal(editor.draft, 4, "the next edit starts from the rating again, not the old draft");
});

test("opening an edit clears the last message", () => {
    const editor = new RatingEditor();
    editor.select(7);
    editor.step("up");
    editor.select(7);
    assert.notEqual(editor.message, undefined);
    editor.select(8);
    assert.equal(editor.message, undefined);
});

test("an older timer cannot clear a newer message", () => {
    const editor = new RatingEditor();
    editor.select(7);
    editor.select(7);
    const first = editor.messageGeneration;
    editor.select(0);
    editor.select(0);
    assert.deepEqual(editor.message, { kind: "saved", score: 6 });
    editor.expireMessage(first);
    assert.deepEqual(editor.message, { kind: "saved", score: 6 });
    editor.expireMessage(editor.messageGeneration);
    assert.equal(editor.message, undefined);
});

test("a reverted save or removal drops its message", () => {
    const saved = new RatingEditor();
    saved.select(4);
    saved.step("up");
    saved.select(4);
    saved.ratingChanged(5);
    assert.deepEqual(saved.message, { kind: "saved", score: 5 }, "the optimistic value matches");
    saved.ratingChanged(4);
    assert.equal(saved.message, undefined, "the server refused it");
    const removed = new RatingEditor();
    removed.select(4);
    for (let index = 0; index < 4; index++) removed.step("down");
    removed.select(4);
    removed.ratingChanged(0);
    assert.deepEqual(removed.message, { kind: "removed" });
    removed.ratingChanged(4);
    assert.equal(removed.message, undefined);
});

test("the hint shows only while editing and after an outcome", () => {
    const editor = new RatingEditor();
    assert.equal(editor.hint(false), undefined, "the idle button carries no hint");
    editor.select(1);
    assert.deepEqual(editor.hint(true), { kind: "editing", isSeries: true });
    editor.step("down");
    assert.deepEqual(editor.hint(true), { kind: "editingNone" });
    editor.select(1);
    assert.deepEqual(editor.hint(false), { kind: "removed" });
    editor.select(0);
    editor.select(0);
    assert.deepEqual(editor.hint(true), { kind: "saved", isSeries: true });
});

// ItemDetailViewModel.setRating through the page owner, against the fake server.
async function setup(rating?: number) {
    const h = await connected();
    await signIn(h);
    const catalog = new FakeDetails();
    catalog.setRating("movie:m0001", rating);
    h.fake.catalog = catalog;
    const profile = (await h.core.profiles.list())[0];
    assert.ok(profile);
    h.core.profiles.select(profile);
    const item = await h.core.session.call({ ...operations.getCatalogItem("movie:m0001"), profileScoped: true });
    const state = new DetailsState(item, h.core.session, () => undefined, async () => undefined);
    state.presentsAlerts = true;
    state.start("personal");
    await h.clock.advance(0);
    return { ...h, catalog, state };
}

function rate(state: DetailsState, steps: number): void {
    state.selectRating();
    for (let index = 0; index < Math.abs(steps); index++) state.stepRating(steps > 0 ? "up" : "down");
    state.selectRating();
}

test("the page opens on the server's rating", async () => {
    const h = await setup(8);
    try {
        assert.equal(h.state.userRating, 8);
        assert.equal(h.state.canRate, true);
    } finally { h.state.stop(); }
});

test("a save shows at once, sends stars times two and stays once the server accepts it", async () => {
    const h = await setup();
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 1);
        assert.equal(h.state.userRating, 7, "3.5 stars shown before the server answers");
        assert.equal(h.state.pending, true);
        await h.clock.advance(0);
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":7}']);
        assert.equal(h.catalog.rating("movie:m0001"), 7);
        assert.equal(h.state.userRating, 7);
        assert.equal(h.state.detail.userRating, 7);
        assert.equal(h.state.pending, false);
        assert.equal(h.state.alert, undefined);
    } finally { h.state.stop(); }
});

test("no stars over a saved rating sends one DELETE and returns to unrated", async () => {
    const h = await setup(2);
    try {
        rate(h.state, -2);
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ["DELETE /ratings/movie%3Am0001"]);
        assert.equal(h.catalog.rating("movie:m0001"), undefined);
        assert.equal(h.state.userRating, undefined);
        assert.deepEqual(h.state.ratingEditor.message, { kind: "removed" });
    } finally { h.state.stop(); }
});

test("only the newest value chosen during a write is sent after it", async () => {
    const h = await setup();
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 0);
        await h.clock.advance(0);
        rate(h.state, 2);
        rate(h.state, -5);
        assert.equal(h.state.userRating, 3);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}'], "never two in flight");
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}', 'PUT /ratings/movie%3Am0001 {"rating":3}']);
        assert.equal(h.state.userRating, 3);
        assert.equal(h.catalog.rating("movie:m0001"), 3);
    } finally { h.state.stop(); }
});

test("a queued value equal to the confirmed one sends nothing", async () => {
    const h = await setup();
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        rate(h.state, 1);
        rate(h.state, -1);
        assert.equal(h.state.userRating, 8);
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":8}'], "an unchanged value sends nothing");
        assert.equal(h.state.userRating, 8);
        assert.equal(h.state.pending, false);
    } finally { h.state.stop(); }
});

test("a refused write puts the confirmed rating back with Couldn't Update Item and drops the queued value", async () => {
    const h = await setup(6);
    try {
        h.catalog.mutationFailure = problem(422, "validation_failed", "Refused");
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        rate(h.state, 1);
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":8}']);
        assert.equal(h.state.userRating, 6);
        assert.equal(h.state.alert?.title, "Couldn't Update Item");
        assert.equal(h.state.alert?.held, undefined);
        assert.equal(h.state.ratingEditor.message, undefined, "Saved goes with the refused value");
        assert.equal(h.state.pending, false);
    } finally { h.state.stop(); }
});

test("an unanswered write is held, never sent again, and Discard Held Change reloads the rating", async () => {
    const h = await setup(4);
    try {
        h.fake.dropNextAnswer("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        assert.equal(h.state.userRating, 4, "nothing unconfirmed is shown as saved");
        assert.equal(h.state.alert?.title, "Change Not Confirmed");
        assert.equal(h.state.alert?.held, "rating");
        h.state.dismissAlert();
        rate(h.state, 1);
        await h.clock.advance(0);
        assert.equal(h.state.alert?.held, "rating", "a held rating shows the alert again instead of sending");
        assert.equal(h.state.userRating, 4);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}']);
        h.state.discardHeld();
        await h.clock.advance(0);
        assert.equal(h.state.userRating, 6, "the lost write had landed");
        assert.equal(h.state.alert, undefined);
        rate(h.state, 1);
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}', 'PUT /ratings/movie%3Am0001 {"rating":7}']);
    } finally { h.state.stop(); }
});

test("a hold outlives the page owner: a reopened title cannot send the held rating", async () => {
    const h = await setup(4);
    const reopened = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    reopened.presentsAlerts = true;
    try {
        h.fake.dropNextAnswer("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        reopened.restore(h.state);
        reopened.start("personal");
        await h.clock.advance(0);
        rate(reopened, 1);
        await h.clock.advance(0);
        assert.equal(reopened.alert?.held, "rating");
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}']);
    } finally { reopened.stop(); }
});

test("a write still out when another screen covers the page lands, and Back shows the saved rating", async () => {
    const h = await setup(4);
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        answer.release();
        await h.clock.advance(0);
        h.state.start("personal");
        await h.clock.advance(0);
        assert.equal(h.catalog.rating("movie:m0001"), 6);
        assert.equal(h.state.userRating, 6, "the page shows what the server saved");
        assert.equal(h.state.alert, undefined);
        assert.equal(h.state.pending, false);
    } finally { h.state.stop(); }
});

test("a write answered after the page stopped still tells the page, so a reload deferred behind it can run", async () => {
    const h = await setup(4);
    let changes = 0;
    const page = new DetailsState(h.state.detail, h.core.session, () => { changes++; }, async () => undefined);
    page.presentsAlerts = true;
    try {
        page.start("personal");
        await h.clock.advance(0);
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(page, 2);
        await h.clock.advance(0);
        page.stop();
        const before = changes;
        answer.release();
        await h.clock.advance(0);
        assert.equal(page.pending, false);
        assert.ok(changes > before, "the page is told the write settled");
    } finally { page.stop(); h.state.stop(); }
});

test("Saved still clears three seconds after the page comes back", async (t) => {
    const h = await setup();
    try {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        rate(h.state, 1);
        await h.clock.advance(0);
        h.state.stop();
        h.state.start("personal");
        assert.notEqual(h.state.ratingEditor.message, undefined);
        t.mock.timers.tick(3000);
        assert.equal(h.state.ratingEditor.message, undefined);
    } finally { h.state.stop(); }
});

test("a title reopened while its rating write is out shows the chosen rating and sends nothing more until that write answers", async () => {
    const h = await setup(4);
    const reopened = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    reopened.presentsAlerts = true;
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        reopened.restore(h.state);
        reopened.start("personal");
        await h.clock.advance(0);
        assert.equal(reopened.userRating, 6, "the reopened page shows the value just chosen");
        reopened.acceptDetail({ ...reopened.detail, userRating: 4 });
        assert.equal(reopened.userRating, 6, "a read answered before the write landed cannot put the older rating back");
        rate(reopened, 1);
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}'], "never two writes in flight for one title");
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}', 'PUT /ratings/movie%3Am0001 {"rating":7}']);
        assert.equal(reopened.userRating, 7);
        assert.equal(h.catalog.rating("movie:m0001"), 7);
        assert.equal(reopened.pending, false);
    } finally { reopened.stop(); }
});

test("a title reopened while its rating write is out inherits the hold when that write goes unanswered", async () => {
    const h = await setup(4);
    const reopened = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    reopened.presentsAlerts = true;
    try {
        h.fake.dropNextAnswer("/ratings/movie%3Am0001");
        rate(h.state, 2);
        h.state.stop();
        reopened.restore(h.state);
        reopened.start("personal");
        rate(reopened, 1);
        await h.clock.advance(0);
        assert.equal(reopened.userRating, 4, "nothing unconfirmed is shown as saved");
        assert.equal(reopened.pending, false);
        rate(reopened, 1);
        await h.clock.advance(0);
        assert.equal(reopened.alert?.held, "rating");
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}'], "the value chosen meanwhile is dropped, never sent");
    } finally { reopened.stop(); }
});

test("a title reopened while its rating write is out shows Couldn't Update Item and drops the value chosen meanwhile when that write is refused", async () => {
    const h = await setup(4);
    const reopened = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    reopened.presentsAlerts = true;
    try {
        h.catalog.mutationFailure = problem(422, "validation_failed", "Refused");
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        reopened.restore(h.state);
        reopened.start("personal");
        rate(reopened, 1);
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}']);
        assert.equal(reopened.userRating, 4);
        assert.equal(reopened.alert?.title, "Couldn't Update Item");
        assert.equal(reopened.pending, false);
    } finally { reopened.stop(); }
});

test("a profile change while a reopened title follows a rating write sends nothing for the new profile", async () => {
    const h = await setup(4);
    const reopened = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    reopened.presentsAlerts = true;
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001", true);
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        reopened.restore(h.state);
        reopened.start("personal");
        rate(reopened, 1);
        const other = (await h.core.profiles.list()).find(profile => profile.id !== "p-owner");
        assert.ok(other);
        h.core.profiles.select(other);
        answer.release();
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}'], "the queued value is dropped with the write it waited on");
        assert.equal(reopened.userRating, 4);
        assert.equal(reopened.alert, undefined);
        assert.equal(reopened.pending, false);
    } finally { reopened.stop(); }
});

test("after A, B, A, the value picked last is saved whichever page of the title it was picked on", async () => {
    const h = await setup(4);
    const second = new DetailsState(h.state.detail, h.core.session, () => undefined, async () => undefined);
    second.presentsAlerts = true;
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.stop();
        second.restore(h.state);
        second.start("personal");
        rate(second, 1);
        second.stop();
        h.state.start("personal");
        rate(h.state, 2);
        const last = h.state.userRating;
        answer.release();
        await h.clock.advance(0);
        assert.equal(h.catalog.rating("movie:m0001"), last, "the earlier page's queued value cannot land after the newer choice");
        assert.equal(h.state.userRating, last);
        assert.equal(second.userRating, last);
        assert.equal(h.state.pending, false);
        assert.equal(second.pending, false);
    } finally { second.stop(); h.state.stop(); }
});

test("a read answered while a rating write is out cannot put the older rating back", async () => {
    const h = await setup(4);
    try {
        const revision = h.state.ratingRevision;
        const answer = h.fake.hold("/ratings/movie%3Am0001");
        rate(h.state, 2);
        await h.clock.advance(0);
        h.state.acceptDetail({ ...h.state.detail, userRating: 4 });
        assert.equal(h.state.userRating, 6);
        answer.release();
        await h.clock.advance(0);
        assert.equal(h.state.userRating, 6);
        assert.notEqual(h.state.ratingRevision, revision, "Browse keeps the page's rating over a read sent before this change");
        h.state.acceptDetail({ ...h.state.detail, userRating: 9 });
        assert.equal(h.state.userRating, 9, "a later read is taken");
    } finally { h.state.stop(); }
});

test("a profile change drops an unanswered rating write without applying its answer or raising an alert", async () => {
    const h = await setup(4);
    try {
        const answer = h.fake.hold("/ratings/movie%3Am0001", true);
        rate(h.state, 2);
        await h.clock.advance(0);
        const other = (await h.core.profiles.list()).find(profile => profile.id !== "p-owner");
        assert.ok(other);
        h.core.profiles.select(other);
        answer.release();
        await h.clock.advance(0);
        assert.equal(h.state.userRating, 4, "the old owner shows its last confirmed rating, not the unconfirmed one");
        assert.equal(h.state.alert, undefined);
        assert.equal(h.state.pending, false);
        assert.equal(h.state.canRate, false);
        rate(h.state, 1);
        await h.clock.advance(0);
        assert.deepEqual(h.catalog.mutations, ['PUT /ratings/movie%3Am0001 {"rating":6}'], "a stopped page sends nothing");
    } finally { h.state.stop(); }
});

test("seasons and episodes cannot be rated", async () => {
    const h = await setup();
    try {
        for (const type of ["season", "episode"] as const) {
            const state = new DetailsState({ ...h.state.detail, type }, h.core.session, () => undefined, async () => undefined);
            state.start("personal");
            rate(state, 1);
            await h.clock.advance(0);
            assert.equal(state.canRate, false);
            assert.equal(state.userRating, undefined);
            state.stop();
        }
        assert.deepEqual(h.catalog.mutations, []);
    } finally { h.state.stop(); }
});
