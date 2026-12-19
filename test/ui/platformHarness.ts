// Stands in for the TV's own webapis.js in the packaged app: the player, key store and remote keys a Samsung TV provides.
import { FakeAVPlay } from "../native/support/fakeAVPlay.ts";
import { FakeKeyManager } from "../native/support/keyManager.ts";

const platform = {
    webapis: { avplay: new FakeAVPlay(), productinfo: { getRealModel: () => "QN55Q60AAFXZA" } },
    tizen: {
        keymanager: new FakeKeyManager(),
        application: { getCurrentApplication: () => ({ exit: () => undefined }) },
        tvinputdevice: { getSupportedKeys: () => [{ name: "MediaPlayPause", code: 10252 }], registerKey: () => undefined },
    },
};

declare global {
    interface Window { webapis: typeof platform.webapis; }
}
Object.assign(window, platform);
