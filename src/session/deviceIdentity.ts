// The install's public device identity. It is not a secret: the server records it for
// display and audit and authorizes nothing on it, so it may live in ordinary web storage.

import {
    CLIENT_NAME_MAX,
    CLIENT_VERSION_MAX,
    DEFAULT_CLIENT_NAME,
    type DeviceHeaders,
    sanitizeHeaderText,
} from "../api/http.ts";

/** Non-secret key/value storage (localStorage). Never holds tokens. */
export interface PublicStorage {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
}

export type RandomBytes = (bytes: Uint8Array) => void;

/** `byteCount` random bytes as lowercase hex. */
export function randomHex(random: RandomBytes, byteCount: number): string {
    const bytes = new Uint8Array(byteCount);
    random(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

const DEVICE_ID_KEY = "silo.native.deviceId";
/** The server's accepted id alphabet and length (auth-api.md, device headers). */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const NAME_MAX = 120;
const PLATFORM_MAX = 40;
const DEVICE_ID_BYTES = 16;

export function loadDeviceId(storage: PublicStorage | undefined, random: RandomBytes): string {
    try {
        const existing = storage?.getItem(DEVICE_ID_KEY);
        if (existing !== null && existing !== undefined && DEVICE_ID_PATTERN.test(existing)) {
            return existing;
        }
    } catch {
        // Storage blocked: fall through to an id for this run only.
    }
    const bytes = new Uint8Array(DEVICE_ID_BYTES);
    random(bytes);
    let id = "";
    bytes.forEach((byte) => {
        id += (byte + 0x100).toString(16).slice(1);
    });
    try {
        storage?.setItem(DEVICE_ID_KEY, id);
    } catch {
        // Not persisted; the server sees a new device next launch, which is harmless.
    }
    return id;
}

export function deviceHeaders(id: string, name: string, platform: string, clientVersion?: string, clientName = DEFAULT_CLIENT_NAME): DeviceHeaders {
    const version = sanitizeHeaderText(clientVersion ?? "", CLIENT_VERSION_MAX, "");
    return {
        id,
        name: sanitizeHeaderText(name, NAME_MAX, "Samsung TV"),
        platform: sanitizeHeaderText(platform, PLATFORM_MAX, "tizen"),
        clientName: sanitizeHeaderText(clientName, CLIENT_NAME_MAX, DEFAULT_CLIENT_NAME),
        ...(version === "" ? {} : { clientVersion: version }),
    };
}
