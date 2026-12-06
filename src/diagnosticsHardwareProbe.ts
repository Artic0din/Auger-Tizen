/**
 * Single-session S95C Hardware Capability Probe.
 *
 * Aggregates all open Tizen hardware unknowns (#1072 YouTube handoff, #1070 voice search,
 * #1077 AVPlay subtitle clock/position, #1074-#1076 AVPlay telemetry/display/audio APIs,
 * #1065/#1066/#244 LAN & Smart Hub privilege ceilings, #29 physical remote media keys,
 * #985 model/HDR reporting) into one redacted JSON snapshot so a single 15-minute physical
 * Samsung TV session settles every open hardware question at once.
 *
 * Intentionally exposes no production UI surface; invoked explicitly over the S95C debug
 * connection (`window.__augerHardwareProbe.run()`).
 */

export interface ProbeEnvironment {
    readonly webapis?: {
        readonly productinfo?: {
            getModel?(): string;
            getModelCode?(): string;
            getFirmware?(): string;
            isUdPanelSupported?(): boolean;
        };
        readonly avinfo?: {
            isHdrTvSupport?(): boolean;
        };
        readonly avplay?: Record<string, unknown>;
        readonly tvaudiocontrol?: {
            getOutputMode?(): unknown;
        };
        readonly voiceinteraction?: Record<string, unknown>;
        readonly preview?: Record<string, unknown>;
    };
    readonly tizen?: {
        readonly ApplicationControl?: new (operation: string, uri?: string | null, mime?: string | null, category?: string | null, data?: unknown[]) => unknown;
        readonly ApplicationControlData?: new (key: string, value: string[]) => unknown;
        readonly application?: {
            getAppInfo?(id: string): { readonly name?: string; readonly version?: string; readonly id?: string };
            launchAppControl?(
                appControl: unknown,
                id: string,
                onSuccess?: () => void,
                onError?: (error: unknown) => void,
            ): void;
        };
        readonly voicecontrol?: Record<string, unknown>;
        readonly systeminfo?: {
            getCapability?(key: string): unknown;
        };
    };
    readonly ApplicationControl?: new (operation: string, uri?: string | null, mime?: string | null, category?: string | null, data?: unknown[]) => unknown;
    readonly ApplicationControlData?: new (key: string, value: string[]) => unknown;
    readonly webkitSpeechRecognition?: unknown;
}

export interface HardwareProbeReport {
    readonly probedAtIso: string;
    readonly device: {
        readonly model: string | null;
        readonly modelCode: string | null;
        readonly firmware: string | null;
        readonly tizenVersion: string | null;
        readonly hdrSupported: boolean | null;
        readonly uhdPanel: boolean | null;
        readonly audioOutputMode: string | null;
    };
    readonly youtubeHandoff: {
        readonly appId: string;
        readonly installed: boolean;
        readonly appVersion: string | null;
        readonly launchAppControlAvailable: boolean;
        readonly error?: string;
    };
    readonly voiceSearch: {
        readonly webapisVoiceInteraction: readonly string[];
        readonly tizenVoiceControl: readonly string[];
        readonly webkitSpeechRecognition: boolean;
    };
    readonly avplaySurface: {
        readonly present: boolean;
        readonly methods: readonly string[];
    };
    readonly platformCeilings: {
        readonly smartHubPreviewApi: boolean;
        readonly mdnsSocketApi: boolean;
    };
}

export interface MediaKeySample {
    readonly keyCode: number;
    readonly key: string;
    readonly repeat: boolean;
    readonly atMs: number;
}

export const SAMSUNG_YOUTUBE_APP_ID = "111299001912";

function safeCall<T>(fn: (() => T | undefined) | undefined): T | null {
    if (typeof fn !== "function") return null;
    try {
        const value = fn();
        return value === undefined ? null : value;
    } catch {
        return null;
    }
}

function formatProbeError(error: unknown): string {
    if (error instanceof Error) return error.message || error.name;
    if (typeof error === "object" && error !== null) {
        const record = error as { readonly name?: unknown; readonly message?: unknown };
        const name = typeof record.name === "string" && record.name !== "" ? record.name : undefined;
        const message = typeof record.message === "string" && record.message !== "" ? record.message : undefined;
        if (name !== undefined && message !== undefined) return `${name}: ${message}`;
        if (message !== undefined) return message;
        if (name !== undefined) return name;
    }
    return String(error);
}

function methodNames(obj: Record<string, unknown> | undefined): readonly string[] {
    if (obj === undefined || obj === null) return [];
    const names = new Set<string>();
    const collect = (target: object, keys: readonly string[]): void => {
        for (const key of keys) {
            if (key === "constructor") continue;
            try {
                const desc = Object.getOwnPropertyDescriptor(target, key);
                if (desc !== undefined && "value" in desc && typeof desc.value === "function") {
                    names.add(key);
                } else if (desc === undefined && typeof obj[key] === "function") {
                    names.add(key);
                }
            } catch {
                // Ignore WebIDL getters that throw in inactive states (e.g., AVPlay NONE).
            }
        }
    };
    try { collect(obj, Object.keys(obj)); } catch { /* Ignore non-enumerable host proxies. */ }
    try {
        const proto = Object.getPrototypeOf(obj) as object | null;
        if (proto !== null && proto !== Object.prototype) {
            collect(proto, Object.getOwnPropertyNames(proto));
        }
    } catch { /* Ignore restricted host prototypes. */ }
    return [...names].sort();
}

export function runHardwareProbe(env: ProbeEnvironment = globalThis as unknown as ProbeEnvironment, now = new Date()): HardwareProbeReport {
    const product = env.webapis?.productinfo;
    const avinfo = env.webapis?.avinfo;
    const tizenVersionRaw = safeCall(() => env.tizen?.systeminfo?.getCapability?.("http://tizen.org/feature/platform.version"));
    const audioOutRaw = safeCall(() => env.webapis?.tvaudiocontrol?.getOutputMode?.());

    let ytInstalled = false;
    let ytVersion: string | null = null;
    let ytError: string | undefined;
    const appApi = env.tizen?.application;
    if (appApi !== undefined && typeof appApi.getAppInfo === "function") {
        try {
            const info = appApi.getAppInfo(SAMSUNG_YOUTUBE_APP_ID);
            ytInstalled = info !== undefined && info !== null;
            ytVersion = typeof info?.version === "string" ? info.version : null;
        } catch (error) {
            ytInstalled = false;
            ytError = formatProbeError(error);
        }
    }

    const AppControl = env.tizen?.ApplicationControl ?? env.ApplicationControl;
    const AppControlData = env.tizen?.ApplicationControlData ?? env.ApplicationControlData;
    const avplay = env.webapis?.avplay;
    return {
        probedAtIso: now.toISOString(),
        device: {
            model: safeCall(() => product?.getModel?.()),
            modelCode: safeCall(() => product?.getModelCode?.()),
            firmware: safeCall(() => product?.getFirmware?.()),
            tizenVersion: typeof tizenVersionRaw === "string" ? tizenVersionRaw : null,
            hdrSupported: safeCall(() => avinfo?.isHdrTvSupport?.()),
            uhdPanel: safeCall(() => product?.isUdPanelSupported?.()),
            audioOutputMode: audioOutRaw === null ? null : String(audioOutRaw),
        },
        youtubeHandoff: {
            appId: SAMSUNG_YOUTUBE_APP_ID,
            installed: ytInstalled,
            appVersion: ytVersion,
            launchAppControlAvailable: typeof appApi?.launchAppControl === "function"
                && typeof AppControl === "function"
                && typeof AppControlData === "function",
            ...(ytError === undefined ? {} : { error: ytError }),
        },
        voiceSearch: {
            webapisVoiceInteraction: methodNames(env.webapis?.voiceinteraction),
            tizenVoiceControl: methodNames(env.tizen?.voicecontrol),
            webkitSpeechRecognition: typeof env.webkitSpeechRecognition === "function",
        },
        avplaySurface: {
            present: avplay !== undefined && avplay !== null,
            methods: methodNames(avplay),
        },
        platformCeilings: {
            smartHubPreviewApi: env.webapis?.preview !== undefined && env.webapis?.preview !== null,
            // Browser/WGT runtimes expose no raw UDP/mDNS socket API under standard Public privileges.
            mdnsSocketApi: false,
        },
    };
}

/**
 * Dry-run or live YouTube Cobalt TV deep-link probe (#1072).
 * Rejects invalid video IDs before invoking Tizen `launchAppControl`.
 */
export function probeYouTubeHandoff(
    videoId: string,
    env: ProbeEnvironment = globalThis as unknown as ProbeEnvironment,
): Promise<{ readonly launched: boolean; readonly error?: string }> {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
        return Promise.resolve({ launched: false, error: "invalid_video_id" });
    }
    const appApi = env.tizen?.application;
    const AppControl = env.tizen?.ApplicationControl ?? env.ApplicationControl;
    const AppControlData = env.tizen?.ApplicationControlData ?? env.ApplicationControlData;
    if (appApi === undefined || typeof appApi.launchAppControl !== "function" || typeof AppControl !== "function" || typeof AppControlData !== "function") {
        return Promise.resolve({ launched: false, error: "launchAppControl_unavailable" });
    }
    return new Promise((resolve) => {
        try {
            const payload = new AppControlData("PAYLOAD", [JSON.stringify({ values: `https://www.youtube.com/watch?v=${videoId}` })]);
            const control = new AppControl("http://tizen.org/appcontrol/operation/view", null, null, null, [payload]);
            appApi.launchAppControl?.(
                control,
                SAMSUNG_YOUTUBE_APP_ID,
                () => resolve({ launched: true }),
                (error) => resolve({ launched: false, error: formatProbeError(error) }),
            );
        } catch (error) {
            resolve({ launched: false, error: formatProbeError(error) });
        }
    });
}

/** Captures raw physical remote media key codes for #29 verification without interfering with app handlers. */
export function startMediaKeyCapture(target: Pick<EventTarget, "addEventListener" | "removeEventListener">, clockNow: () => number = () => Date.now()): () => readonly MediaKeySample[] {
    const samples: MediaKeySample[] = [];
    const onKeyDown = (event: Event): void => {
        const keyEvent = event as KeyboardEvent;
        samples.push({
            keyCode: keyEvent.keyCode,
            key: keyEvent.key ?? "",
            repeat: Boolean(keyEvent.repeat),
            atMs: clockNow(),
        });
    };
    target.addEventListener("keydown", onKeyDown, true);
    return () => {
        target.removeEventListener("keydown", onKeyDown, true);
        return [...samples];
    };
}
