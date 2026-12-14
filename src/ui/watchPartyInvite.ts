// Apple's WatchPartyInvitation and WatchPartyLobbyPolicy.inviteURL: invitation links bind a room proof
// to a specific server authority so the token is never forwarded to another server.

import { MAX_JOIN_TOKEN_LENGTH } from "../contracts/v2/watchTogether.ts";

const SUFFIX = "/rooms/join";
const APP_SCHEMES = new Set(["sauger:", "silo:"]);

export interface ParsedWatchPartyInvitation {
    readonly serverUrl: string;
    readonly joinToken: string;
}

function isPlainHttpUrl(url: URL, raw: string): boolean {
    return (url.protocol === "https:" || url.protocol === "http:")
        && url.hostname !== ""
        && url.username === ""
        && url.password === ""
        && url.hash === ""
        && !raw.includes("#")
        && !hasAtInAuthority(raw);
}

/** The scheme, host, port and path of a server, or undefined for anything that is not a plain http(s) server address. */
function authority(value: string): string | undefined {
    let url: URL;
    try { url = new URL(value); } catch { return undefined; }
    if (!isPlainHttpUrl(url, value) || url.search !== "" || value.includes("?")) return undefined;
    const port = url.port === "" ? (url.protocol === "https:" ? "443" : "80") : url.port;
    return `${url.protocol}//${url.hostname}:${port}/${url.pathname.replace(/^\/+|\/+$/g, "")}`;
}

function hasAtInAuthority(raw: string): boolean {
    const schemeEnd = raw.indexOf("://");
    if (schemeEnd < 0) return false;
    const afterScheme = raw.slice(schemeEnd + 3);
    const authorityEnd = afterScheme.search(/[/?#]/);
    const authorityPart = authorityEnd < 0 ? afterScheme : afterScheme.slice(0, authorityEnd);
    return authorityPart.includes("@");
}

function singleParam(params: URLSearchParams, name: string): string | undefined {
    const values = params.getAll(name);
    if (values.length !== 1) return undefined;
    const value = values[0];
    return value === undefined || value === "" ? undefined : value;
}

function validJoinToken(params: URLSearchParams): string | undefined {
    const token = singleParam(params, "token");
    if (token === undefined || token.trim() === "" || token.length > MAX_JOIN_TOKEN_LENGTH) return undefined;
    return token;
}

/** True when both URLs refer to the same http(s) server scheme, host, port and base path. */
export function sameServer(first: string, second: string): boolean {
    const a = authority(first);
    const b = authority(second);
    return a !== undefined && a === b;
}

/** Parses `https://<server>/rooms/join?token=…`, `sauger://watch-party?server=…&token=…`, or `silo://watch-party?server=…&token=…`. */
export function parseWatchPartyInvitation(raw: string): ParsedWatchPartyInvitation | undefined {
    const trimmed = raw.trim();
    if (trimmed === "" || trimmed.includes("#") || hasAtInAuthority(trimmed)) return undefined;
    let url: URL;
    try { url = new URL(trimmed); } catch { return undefined; }
    const scheme = url.protocol.toLowerCase();

    if (APP_SCHEMES.has(scheme)) {
        if (url.hostname.toLowerCase() !== "watch-party" || (url.pathname !== "" && url.pathname !== "/") || url.port !== "" || url.username !== "" || url.password !== "" || url.hash !== "") {
            return undefined;
        }
        const joinToken = validJoinToken(url.searchParams);
        const rawServer = singleParam(url.searchParams, "server");
        if (joinToken === undefined || rawServer === undefined || authority(rawServer) === undefined) {
            return undefined;
        }
        const server = new URL(rawServer);
        return { serverUrl: `${server.origin}${server.pathname}`.replace(/\/+$/, ""), joinToken };
    }

    if (!isPlainHttpUrl(url, trimmed) || !url.pathname.endsWith(SUFFIX)) return undefined;
    const joinToken = validJoinToken(url.searchParams);
    if (joinToken === undefined) return undefined;
    return {
        serverUrl: `${url.origin}${url.pathname.slice(0, -SUFFIX.length)}`.replace(/\/+$/, ""),
        joinToken,
    };
}

/**
 * The shareable web link for a room (`https://<server>/rooms/join?token=…`). A relative invite path is joined to
 * `serverUrl`; the link must carry exactly one non-empty token and name the same server, since its proof must
 * never go to a different one.
 */
export function inviteUrl(invitePath: string, serverUrl: string): string | undefined {
    let server: URL;
    try { server = new URL(serverUrl); } catch { return undefined; }
    let link: URL;
    let rawLink = invitePath;
    try {
        const relative = !/^[a-z][a-z0-9+.-]*:/i.test(invitePath) && !invitePath.startsWith("//");
        if (relative) {
            const parsed = new URL(invitePath, "https://invite.invalid");
            if (parsed.pathname !== SUFFIX) return undefined;
            rawLink = `${server.origin}${server.pathname.replace(/\/+$/, "")}${SUFFIX}${parsed.search}`;
            link = new URL(rawLink);
        } else {
            link = new URL(invitePath);
        }
    } catch { return undefined; }
    if (!isPlainHttpUrl(link, rawLink) || !link.pathname.endsWith(SUFFIX)) return undefined;
    if (validJoinToken(link.searchParams) === undefined) return undefined;
    return sameServer(`${link.origin}${link.pathname.slice(0, -SUFFIX.length)}`, serverUrl) ? link.href : undefined;
}
