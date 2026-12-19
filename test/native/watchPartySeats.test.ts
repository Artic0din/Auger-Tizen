import assert from "node:assert/strict";
import { test } from "node:test";
import { avatarColors } from "../../src/ui/watchPartySeats.ts";

const PALETTE = ["#5A4A8A", "#8A5A3A", "#3A7A6A", "#7A3A5A", "#4A6A8A", "#7A6A2A"];

/** Apple's hash as Swift runs it: djb2 in a wrapping 64-bit Int, then the magnitude modulo the palette. */
function swiftIndex(id: string): number {
    let hash = 5381n;
    for (const scalar of id) hash = BigInt.asIntN(64, hash * 33n + BigInt(scalar.codePointAt(0) ?? 0));
    return Number((hash < 0n ? -hash : hash) % 6n);
}

test("a seat's colours follow Apple's 64-bit hash, through overflow and negative values", () => {
    const ids = ["", "1:2", "user:profile", "\u{1F600}:\u{10FFFF}", "0192f0c1-7f3e-7a51-9d1c-5f2b6c8e4a10:0192f0c1-8a2b-7c44-b1de-0d9a3f7e6b25"];
    for (let seed = 1; seed <= 2000; seed++) ids.push(Array.from({ length: seed % 48 }, (_, at) => String.fromCodePoint(33 + (seed * 7919 + at * 104729) % 9000)).join(""));
    const seen = new Set<number>();
    for (const id of ids) {
        const index = swiftIndex(id);
        seen.add(index);
        assert.equal(avatarColors(id)[0], PALETTE[index], JSON.stringify(id));
    }
    assert.equal(seen.size, PALETTE.length, "every colour is reached");
});
