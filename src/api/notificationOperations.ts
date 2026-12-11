import { decodeNotificationCapability, decodeNotificationPage, decodeUnreadCount } from "../contracts/v2/notifications.ts";
import type { RequestSpec } from "./http.ts";

function get<T>(path: string, decode: (value: unknown) => T): RequestSpec<T> {
    return { method: "GET", path: `/notifications${path}`, retry: "safe", decode };
}

function post(path: string, body: Record<string, string>): RequestSpec<undefined> {
    return { method: "POST", path: `/notifications/${path}`, retry: "never", replayAfterRefresh: false, body, decode: () => undefined };
}

export const notificationOperations = {
    capabilities: () => get("/capabilities", decodeNotificationCapability),
    list: (cursor?: string, limit = 24) => {
        const query = new URLSearchParams({ limit: String(limit), status: "all" });
        if (cursor !== undefined) query.set("cursor", cursor);
        return get("?" + query.toString(), decodeNotificationPage);
    },
    unreadCount: () => get("/unread-count", decodeUnreadCount),
    markRead: (id: string) => post(encodeURIComponent(id) + "/read", {}),
    markAllRead: (through: string) => post("read-all", { through }),
};
