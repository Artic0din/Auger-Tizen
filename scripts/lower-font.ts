// Below Chromium 79 nothing picks Inter's shape for a size, and asking with `font-variation-settings` makes a font for every element,
// 20 ms each on Chromium 63. Fonts are shared by `font-stretch`, so older TVs get a copy of Inter whose size axis answers to that.
import { readFileSync, writeFileSync } from "node:fs";
import { brotliCompressSync, brotliDecompressSync, constants } from "node:zlib";

/** Inter's shapes run from 14px to 32px. A stretch of 112.5% or more would pick a wide system font for the letters Inter lacks. */
const SIZES = [14, 32] as const, STRETCHES = [100, 109] as const;
export const STRETCH_RANGE = STRETCHES.map(each => `${each}%`).join(" ");

/** The `font-stretch` for text of `px`, in the quarters Chromium keeps. */
export function stretchOf(px: number): string {
    const size = Math.min(SIZES[1], Math.max(SIZES[0], px));
    return `${STRETCHES[0] + Math.round((size - SIZES[0]) * 2) / 4}%`;
}

/** An `fvar` axis record up to its largest value: the tag, then the smallest, usual and largest values in 16.16. */
function axis(tag: string, [least, most]: readonly [number, number]): Buffer {
    const record = Buffer.alloc(16);
    record.write(tag, "latin1");
    [least, least, most].forEach((value, index) => record.writeInt32BE(value * 0x10000, 4 + index * 4));
    return record;
}

export function lowerFontSource(font: Buffer): Buffer {
    if (font.toString("latin1", 0, 4) !== "wOF2") throw new Error("The font is not WOFF2");
    // Each table entry: flags, a tag when it is not a well-known one, its length, and its length once transformed.
    let at = 48;
    const skipLength = (): void => { while ((font[at++] ?? 0) & 0x80); };
    for (let tables = font.readUInt16BE(12); tables > 0; tables--) {
        const flags = font[at++] ?? 0, table = flags & 0x3f, version = flags >> 6;
        if (table === 0x3f) at += 4;
        skipLength();
        // `glyf` (10) and `loca` (11) are transformed unless their version is 3, any other table only when it is not 0.
        if (table === 10 || table === 11 ? version !== 3 : version !== 0) skipLength();
    }
    const data = brotliDecompressSync(font.subarray(at, at + font.readUInt32BE(20))), was = axis("opsz", SIZES), place = data.indexOf(was);
    if (place < 0 || data.includes(was, place + 1)) throw new Error("The font has no size axis from 14 to 32");
    axis("wdth", STRETCHES).copy(data, place);
    const packed = brotliCompressSync(data, { params: { [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_FONT, [constants.BROTLI_PARAM_QUALITY]: 9 } });
    const lowered = Buffer.concat([font.subarray(0, at), packed, Buffer.alloc(-(at + packed.length) & 3)]);
    lowered.writeUInt32BE(lowered.length, 8);
    lowered.writeUInt32BE(packed.length, 20);
    return lowered;
}

export function lowerFont(file: string, loweredFile: string): void {
    writeFileSync(loweredFile, lowerFontSource(readFileSync(file)));
}
