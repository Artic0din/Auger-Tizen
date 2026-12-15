import type { FetchLike } from "../api/http.ts";

let artworkFetch: FetchLike | undefined;
const READ_TIMEOUT_MS = 3000;
/** Artwork larger than this is drawn as served: a 4K JPEG backdrop is about 2 MB, so 8 MB leaves room without holding a runaway body. */
const MAX_ARTWORK_BYTES = 8 * 1024 * 1024;

/** Platform's fetch, for reading artwork again to decode it off the main thread. Unset, artwork is drawn as served. */
export function useArtworkFetch(fetch: FetchLike | undefined): void {
    artworkFetch = fetch;
}

/** Whether artworkBitmap can read artwork at all, so callers without it keep their synchronous path. */
export function canReadArtwork(): boolean {
    return artworkFetch !== undefined;
}

/**
 * Decodes artwork at the given size off the main thread (createImageBitmap of the fetched bytes). Undefined when no
 * fetch is installed, the server refuses CORS, or the runtime cannot decode the type (SVG); callers keep their old path.
 */
export async function artworkBitmap(url: string, size: { width: number; height: number }): Promise<ImageBitmap | undefined> {
    const read = artworkFetch;
    if (read === undefined) return undefined;
    try {
        // A loaded card waits for this copy before it fades in, so a stalled read falls back to the original.
        const response = await read(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
        if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_ARTWORK_BYTES) return undefined;
        const body = await cappedBody(response);
        if (body === undefined) return undefined;
        return await createImageBitmap(body, { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "medium" });
    } catch {
        return undefined;
    }
}

/** The response body, or undefined once it passes MAX_ARTWORK_BYTES; a body with no length is cancelled there. */
async function cappedBody(response: Response): Promise<Blob | undefined> {
    const reader = response.body?.getReader();
    if (reader === undefined) {
        const whole = await response.blob();
        return whole.size > MAX_ARTWORK_BYTES ? undefined : whole;
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_ARTWORK_BYTES) { void reader.cancel(); return undefined; }
        chunks.push(value as Uint8Array<ArrayBuffer>);
    }
    return new Blob(chunks, { type: response.headers.get("content-type") ?? "" });
}
