import {
    decodePlaybackControlCapabilities,
    decodePlaybackControlTicket,
    type PlaybackControlCapabilities,
    type PlaybackControlTicket,
} from "../contracts/v2/playbackControl.ts";
import type { RequestSpec } from "./http.ts";

export const playbackControlOperations = {
    playbackControlCapabilities: (): RequestSpec<PlaybackControlCapabilities> => ({
        method: "GET",
        path: "/playback/sessions/control/capabilities",
        retry: "safe",
        decode: decodePlaybackControlCapabilities,
    }),
    playbackControlTicket: (sessionId: string, installationId?: string): RequestSpec<PlaybackControlTicket> => ({
        method: "POST",
        path: `/playback/sessions/${encodeURIComponent(sessionId)}/control/ws-ticket`,
        retry: "never",
        replayAfterRefresh: false,
        body: installationId === undefined ? {} : { installation_id: installationId },
        decode: decodePlaybackControlTicket,
    }),
};
