import { remoteKey } from "./keys.ts";
import { listenSelectRelease, releasedSelect, swallowSelect } from "./selectRelease.ts";
import { actions, button, el } from "./screen.ts";
import { onCatalogLoaded, translate } from "../i18n/translate.ts";

export interface ExitDialog { destroy(): void; }

export function mountExitDialog(root: HTMLElement, exit: () => void, closed: () => void): ExitDialog {
    let previous = document.activeElement;
    const overlay = el("section", "app-exit");
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "exit-title");
    const panel = el("div", "app-exit-panel");
    const title = el("h1", "signin-title", "Exit Sauger?");
    title.id = "exit-title";
    const status = el("p", "signin-text signin-error");
    status.setAttribute("role", "alert");
    let destroyed = false;
    const destroy = (): void => {
        if (!destroyed) {
            destroyed = true;
            // Select may still be down; the rest of that press must not reach the screen underneath.
            swallowSelect();
            window.removeEventListener("keydown", onKey, true);
            window.removeEventListener("keyup", onRelease, true);
            document.removeEventListener("focusin", onFocus, true);
            stopCatalog();
            overlay.remove();
            closed();
        }
    };
    const cancel = (): void => {
        destroy();
        if (previous instanceof HTMLElement && previous.isConnected) {
            previous.focus();
        }
    };
    const confirm = (): void => {
        try {
            exit();
            destroy();
        } catch {
            status.textContent = "Could not exit Sauger.";
        }
    };
    const yes = button("exit", "Exit", confirm);
    const no = button("cancel-exit", translate("common.cancel"), cancel);
    // A cold launch can open this before the shown language's file lands: the label is rewritten on the same button, so focus and a held press stay.
    const stopCatalog = onCatalogLoaded(() => { no.element.textContent = translate("common.cancel"); });
    let focused = no.element;
    const onFocus = (event: FocusEvent): void => {
        if (event.target instanceof HTMLElement) {
            if (overlay.contains(event.target)) {
                focused = event.target;
            } else {
                previous = event.target;
                focused.focus();
            }
        }
    };
    const onKey = (event: KeyboardEvent): void => {
        const key = remoteKey(event);
        if (key === undefined) {
            return;
        }
        // The dialog is modal; the underlying screen must not also navigate on this key.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (key === "back") {
            cancel();
        } else if (key === "left" || key === "up") {
            yes.element.focus();
        } else if (key === "right" || key === "down") {
            no.element.focus();
        }
        // Enter waits for its release (onRelease).
    };
    const onRelease = (event: KeyboardEvent): void => {
        if (remoteKey(event) !== "enter") {
            return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        // tvOS runs a button when Select is released on it; a press cancelled or made elsewhere runs nothing.
        const pressed = releasedSelect();
        if (pressed === undefined || pressed !== document.activeElement) {
            return;
        }
        if (pressed === yes.element) {
            confirm();
        } else if (pressed === no.element) {
            cancel();
        }
    };
    for (const node of [title, status, actions([yes, no])]) {
        panel.appendChild(node);
    }
    overlay.appendChild(panel);
    // Screen owners replace the app root while asynchronous requests settle.
    root.ownerDocument.body.appendChild(overlay);
    listenSelectRelease();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onRelease, true);
    document.addEventListener("focusin", onFocus, true);
    no.element.focus();
    return { destroy };
}
