import assert from "node:assert/strict";
import { test } from "node:test";
import { ScreenLog } from "../../src/screenLog.ts";

function setup(saved?: string) {
    const store = new Map<string, string>(saved === undefined ? [] : [["sauger.screenLog", saved]]);
    const drawn: (string | undefined)[] = [];
    const log = new ScreenLog(text => { drawn.push(text); });
    log.attach({ getItem: key => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value); }, removeItem: key => { store.delete(key); } }, "1.0.0");
    return { log, store, drawn };
}

test("the on-screen log is off by default and then draws nothing and returns the request untouched", () => {
    const { log, drawn } = setup();
    const reply = Promise.resolve(new Response("{}", { status: 500 }));
    assert.equal(log.request("https://silo.example.test/api/v2/home", undefined, () => reply), reply);
    log.write("ignored");
    assert.deepEqual(drawn, []);
});

test("switching the log on is saved, and switching it off removes the box", () => {
    const { log, store, drawn } = setup();
    log.setEnabled(true);
    assert.equal(store.get("sauger.screenLog"), "1");
    assert.match(drawn.at(-1) ?? "", /log switched on/);
    log.setEnabled(false);
    assert.equal(store.has("sauger.screenLog"), false);
    assert.equal(drawn.at(-1), undefined);
    assert.equal(setup("1").log.enabled, true);
});

test("a failed request is shown without its query string or long path segments", async () => {
    const { log, drawn } = setup("1");
    await log.request("https://silo.example.test/api/v2/stream/abcdefghijklmnopqrstuvwxyz?token=SECRET", undefined, () => Promise.resolve(new Response("", { status: 403 })));
    const text = drawn.at(-1) ?? "";
    assert.match(text, /GET \/api\/v2\/stream\/abcdef… -> 403/);
    assert.doesNotMatch(text, /SECRET|example/);
    log.write("Failed https://silo.example.test/a.jpg?sig=SECRET");
    assert.doesNotMatch(drawn.at(-1) ?? "", /SECRET/);
});
