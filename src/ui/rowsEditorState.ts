// silo-apple b4da090b TVHomeCustomizeOverlay.swift (the composite arrange control) and
// Screens/Home/HomeSectionsEditorModel.swift (rows, saves, settle), AGPL-3.0-or-later.

import type { ProfileSectionSetting, SectionOverride } from "../contracts/v2/profileSections.ts";
import { layoutOverrides } from "./profileHomeLayout.ts";

export type FooterAction = "retry" | "hidden-rows" | "done";
export type RowOption = "toggle-visibility" | "move-top" | "move-bottom" | "delete";
export type Direction = "up" | "down" | "left" | "right";

/** The one focus owner of the list and the footer. A `rows` key is a row id, visible or (while the hidden list is open) hidden. */
export type EditorFocus = { readonly zone: "rows"; readonly key: string } | { readonly zone: "footer"; readonly key: FooterAction };

export type EditorPhase = { readonly kind: "loading" } | { readonly kind: "failed"; readonly message: string } | { readonly kind: "ready" };

/** A save on its way to the server: the rows it records and the override set `replaceProfileSectionOverrides` sends. */
export interface PendingSave {
    readonly rows: readonly ProfileSectionSetting[];
    readonly overrides: readonly SectionOverride[];
}

/** One change to the page's rows, kept so a failed save can replay it on the rows the server holds (Apple's `PendingEdit.applyTo`). */
export type RowsEdit = (rows: readonly ProfileSectionSetting[]) => readonly ProfileSectionSetting[];

/** A grabbed row: its visible index when grabbed and where Up and Down have slid it. Nothing saves until the drop. */
export interface Grab {
    readonly id: string;
    readonly origin: number;
    readonly index: number;
}

export interface RowsEditorState {
    readonly phase: EditorPhase;
    /** Every row in page order, hidden rows included, with each accepted edit. */
    readonly rows: readonly ProfileSectionSetting[];
    /** The rows as the server last confirmed them: `layoutOverrides`' baseline and what a refused save restores. */
    readonly baseline: readonly ProfileSectionSetting[];
    /** The override set the server last confirmed. */
    readonly saved: readonly SectionOverride[];
    readonly focus: EditorFocus;
    readonly grab: Grab | undefined;
    /** The row whose Row Options are open; they own focus until closed. */
    readonly options: string | undefined;
    readonly hiddenExpanded: boolean;
    readonly inFlight: PendingSave | undefined;
    /** Edits not yet in a sent save: a refused or lost save replays them, as Apple's `pendingEdits`. */
    readonly unsent: readonly RowsEdit[];
    readonly saveError: string | undefined;
    /** A save failed since the last Done that showed it: Done stays open once, as Apple's `waitForPendingSaves`. */
    readonly unacknowledgedFailure: boolean;
    /** Done or Back was pressed; the editor leaves once saves settle. */
    readonly leaving: boolean;
    readonly closed: boolean;
    /** A save reached, or may have reached, the server: the page reloads its rows. */
    readonly changed: boolean;
    /** The first loaded rows moved focus off the footer once (`hasSeededHighlight`). */
    readonly seeded: boolean;
}

export type EditorAction =
    | { readonly type: "loaded"; readonly rows: readonly ProfileSectionSetting[]; readonly saved: readonly SectionOverride[] }
    | { readonly type: "loadFailed"; readonly message: string }
    | { readonly type: "move"; readonly direction: Direction }
    /** Select on `target`, or on the focused item. */
    | { readonly type: "select"; readonly target?: EditorFocus }
    | { readonly type: "playPause" }
    | { readonly type: "back" }
    | { readonly type: "chooseOption"; readonly option: RowOption }
    | { readonly type: "saveStarted"; readonly save: PendingSave }
    | { readonly type: "saveSucceeded" }
    | { readonly type: "saveFailed"; readonly message: string; readonly uncertain: boolean };

const DONE: EditorFocus = { zone: "footer", key: "done" };

export function initialEditorState(): RowsEditorState {
    return {
        phase: { kind: "loading" }, rows: [], baseline: [], saved: [], focus: DONE, grab: undefined, options: undefined, hiddenExpanded: false,
        inFlight: undefined, unsent: [], saveError: undefined, unacknowledgedFailure: false, leaving: false, closed: false, changed: false, seeded: false,
    };
}

/** The rows as shown: a grabbed row sits where it was slid, among the visible rows only. */
export function displayedRows(state: RowsEditorState): readonly ProfileSectionSetting[] {
    const grab = state.grab;
    if (grab === undefined) return state.rows;
    return slide(grab.id, grab.index)(state.rows);
}

export const visibleRows = (state: RowsEditorState): readonly ProfileSectionSetting[] => displayedRows(state).filter(row => !row.hidden);
export const hiddenRows = (state: RowsEditorState): readonly ProfileSectionSetting[] => displayedRows(state).filter(row => row.hidden);

/** `activeFooterActions`, without Add Row and Options (#1014). */
export function footerActions(state: RowsEditorState): readonly FooterAction[] {
    if (state.phase.kind === "failed") return ["retry", "done"];
    return state.phase.kind === "ready" && state.rows.some(row => row.hidden) ? ["hidden-rows", "done"] : ["done"];
}

/** `verticalTargets`: the visible rows, then the hidden rows while their list is open. */
export function verticalTargets(state: RowsEditorState): readonly string[] {
    if (state.phase.kind !== "ready") return [];
    return [...visibleRows(state), ...(state.hiddenExpanded ? hiddenRows(state) : [])].map(row => row.id);
}

/** `rowOptionsItems`: Hide or Show; Move to Top and Bottom for a visible row, off at its end; Delete for a profile-built row. */
export function rowOptions(state: RowsEditorState, id: string): readonly { readonly option: RowOption; readonly enabled: boolean }[] {
    const row = state.rows.find(candidate => candidate.id === id);
    if (row === undefined) return [];
    const visible = visibleRows(state);
    const items: { option: RowOption; enabled: boolean }[] = [{ option: "toggle-visibility", enabled: true }];
    if (!row.hidden) {
        items.push({ option: "move-top", enabled: visible[0]?.id !== id }, { option: "move-bottom", enabled: visible[visible.length - 1]?.id !== id });
    }
    if (row.isCustom) items.push({ option: "delete", enabled: true });
    return items;
}

/** The next save to send, once none is out and the rows differ from what the server confirmed. Saves therefore run one at a time, each with the latest rows. */
export function nextSave(state: RowsEditorState, newId?: () => string): PendingSave | undefined {
    if (state.phase.kind !== "ready" || state.inFlight !== undefined || sameLayout(state.rows, state.baseline)) return undefined;
    return { rows: state.rows, overrides: layoutOverrides(state.rows, state.baseline, state.saved, newId) };
}

export function reduceEditor(state: RowsEditorState, action: EditorAction): RowsEditorState {
    if (state.closed) return state;
    switch (action.type) {
        case "loaded": {
            const loaded: RowsEditorState = {
                ...state, phase: { kind: "ready" }, rows: replay(state.unsent, action.rows), baseline: action.rows, saved: action.saved, grab: undefined, options: undefined,
                saveError: state.unacknowledgedFailure ? state.saveError : undefined,
            };
            const first = loaded.rows.find(row => !row.hidden);
            if (!state.seeded && first !== undefined) return settle(normalize({ ...loaded, seeded: true, focus: { zone: "rows", key: first.id } }));
            return settle(normalize(loaded));
        }
        case "loadFailed":
            return settle({ ...state, phase: { kind: "failed", message: action.message }, saveError: action.message, focus: { zone: "footer", key: "retry" } });
        case "move":
            return state.leaving || state.options !== undefined ? state : move(state, action.direction);
        case "select":
            return state.leaving || state.options !== undefined ? state : select(state, action.target);
        case "playPause":
            if (state.leaving || state.options !== undefined || state.grab !== undefined || state.phase.kind !== "ready" || state.focus.zone !== "rows") return state;
            return { ...state, options: state.focus.key };
        case "back":
            if (state.leaving) return state;
            if (state.options !== undefined) return normalize({ ...state, options: undefined });
            if (state.grab !== undefined) return { ...state, grab: undefined };
            return settle({ ...state, leaving: true });
        case "chooseOption":
            return state.options === undefined ? state : chooseOption(state, state.options, action.option);
        case "saveStarted":
            return { ...state, inFlight: action.save, unsent: [] };
        case "saveSucceeded": {
            const sent = state.inFlight;
            if (sent === undefined) return state;
            return settle({
                ...state, inFlight: undefined, baseline: sent.rows, saved: sent.overrides, changed: true,
                saveError: state.unacknowledgedFailure ? state.saveError : undefined,
            });
        }
        case "saveFailed": {
            if (state.inFlight === undefined) return state;
            const failed = { ...state, inFlight: undefined, saveError: action.message, unacknowledgedFailure: true, grab: undefined };
            // A PUT whose answer was lost may have landed: read the layout again rather than guess (`APIv2MutationOutcome.mayHaveApplied`).
            if (action.uncertain) return settle({ ...failed, phase: { kind: "loading" }, options: undefined, changed: true });
            const restored = { ...failed, rows: replay(state.unsent, state.baseline) };
            return settle(normalize({ ...restored, options: restored.rows.some(row => row.id === state.options) ? state.options : undefined }));
        }
    }
}

function move(state: RowsEditorState, direction: Direction): RowsEditorState {
    const grab = state.grab;
    if (grab !== undefined) {
        const count = state.rows.filter(row => !row.hidden).length;
        const index = direction === "up" ? grab.index - 1 : direction === "down" ? grab.index + 1 : grab.index;
        return index < 0 || index >= count || index === grab.index ? state : { ...state, grab: { ...grab, index } };
    }
    const targets = verticalTargets(state);
    const actions = footerActions(state);
    const focus = state.focus;
    if (focus.zone === "footer") {
        const index = actions.indexOf(focus.key);
        const key = direction === "left" ? actions[index - 1] : direction === "right" ? actions[index + 1] : undefined;
        if (key !== undefined) return { ...state, focus: { zone: "footer", key } };
        const last = targets[targets.length - 1];
        return direction === "up" && last !== undefined ? { ...state, focus: { zone: "rows", key: last } } : state;
    }
    const index = targets.indexOf(focus.key);
    if (direction === "up") {
        const previous = targets[index - 1];
        return index > 0 && previous !== undefined ? { ...state, focus: { zone: "rows", key: previous } } : state;
    }
    if (direction === "down") {
        const following = targets[index + 1];
        return following !== undefined ? { ...state, focus: { zone: "rows", key: following } } : { ...state, focus: { zone: "footer", key: actions[0] ?? "done" } };
    }
    return direction === "right" && state.phase.kind === "ready" ? { ...state, options: focus.key } : state;
}

function select(state: RowsEditorState, target: EditorFocus | undefined): RowsEditorState {
    const grab = state.grab;
    if (grab !== undefined) {
        return edit({ ...state, grab: undefined, focus: { zone: "rows", key: grab.id } }, drop(state, grab));
    }
    const focused = target !== undefined && isTarget(state, target) ? { ...state, focus: target } : state;
    const focus = focused.focus;
    if (focus.zone === "rows") {
        if (focused.phase.kind !== "ready") return focused;
        const row = focused.rows.find(candidate => candidate.id === focus.key);
        if (row === undefined) return focused;
        if (row.hidden) return edit(focused, setHidden(row.id, false));
        const origin = visibleRows(focused).findIndex(candidate => candidate.id === row.id);
        return { ...focused, grab: { id: row.id, origin, index: origin } };
    }
    switch (focus.key) {
        case "retry":
            return { ...focused, phase: { kind: "loading" }, saveError: focused.unacknowledgedFailure ? focused.saveError : undefined, focus: DONE };
        case "hidden-rows": {
            const expanded = !focused.hiddenExpanded;
            const first = focused.rows.find(row => row.hidden);
            return { ...focused, hiddenExpanded: expanded, focus: expanded && first !== undefined ? { zone: "rows", key: first.id } : focus };
        }
        case "done":
            return settle({ ...focused, leaving: true });
    }
}

function chooseOption(state: RowsEditorState, id: string, option: RowOption): RowsEditorState {
    if (state.phase.kind !== "ready" || !rowOptions(state, id).some(item => item.option === option && item.enabled)) return state;
    const row = state.rows.find(candidate => candidate.id === id);
    if (row === undefined) return state;
    const closed = { ...state, options: undefined };
    const onRow: EditorFocus = { zone: "rows", key: id };
    const elsewhere = (rows: readonly ProfileSectionSetting[]): EditorFocus => {
        const other = rows.find(candidate => !candidate.hidden && candidate.id !== id);
        return other === undefined ? DONE : { zone: "rows", key: other.id };
    };
    switch (option) {
        case "toggle-visibility": {
            const change = setHidden(id, !row.hidden);
            return edit({ ...closed, focus: row.hidden ? onRow : elsewhere(change(state.rows)) }, change);
        }
        case "move-top":
            return edit({ ...closed, focus: onRow }, moveTo(id, "top"));
        case "move-bottom":
            return edit({ ...closed, focus: onRow }, moveTo(id, "bottom"));
        case "delete": {
            const change: RowsEdit = rows => rows.filter(candidate => candidate.id !== id);
            return edit({ ...closed, focus: elsewhere(change(state.rows)) }, change);
        }
    }
}

/** `applyEdit`: the change is shown at once and saved next; with no save out, it starts afresh and clears the last error. */
function edit(state: RowsEditorState, change: RowsEdit): RowsEditorState {
    const rows = change(state.rows);
    // As Apple's `applyEdit`, a change that leaves the rows as they are is no edit: replaying it later would move rows.
    if (sameLayout(rows, state.rows)) return normalize(state);
    const fresh = state.inFlight === undefined ? { saveError: undefined, unacknowledgedFailure: false } : {};
    return normalize({ ...state, ...fresh, rows, unsent: [...state.unsent, change] });
}

function replay(edits: readonly RowsEdit[], rows: readonly ProfileSectionSetting[]): readonly ProfileSectionSetting[] {
    return edits.reduce((current, change) => change(current), rows);
}

/** `waitForPendingSaves` then close: leave once nothing is out or unsaved, or stay once to show a failure that was not yet seen. */
function settle(state: RowsEditorState): RowsEditorState {
    if (!state.leaving || state.inFlight !== undefined || (state.phase.kind === "ready" && !sameLayout(state.rows, state.baseline))) return state;
    return state.unacknowledgedFailure ? { ...state, leaving: false, unacknowledgedFailure: false } : { ...state, leaving: false, closed: true };
}

/** `normalizeHighlight`: focus moves only when its item has gone. */
function normalize(state: RowsEditorState): RowsEditorState {
    return isTarget(state, state.focus) ? state : { ...state, focus: fallback(state) };
}

function fallback(state: RowsEditorState): EditorFocus {
    const first = verticalTargets(state)[0];
    return first === undefined ? DONE : { zone: "rows", key: first };
}

function isTarget(state: RowsEditorState, focus: EditorFocus): boolean {
    return focus.zone === "rows" ? verticalTargets(state).includes(focus.key) : footerActions(state).includes(focus.key);
}

function setHidden(id: string, hidden: boolean): RowsEdit {
    return rows => rows.map(row => row.id === id ? { ...row, hidden } : row);
}

function moveTo(id: string, end: "top" | "bottom"): RowsEdit {
    return rows => reorderVisible(rows, visible => {
        const row = visible.find(candidate => candidate.id === id);
        if (row === undefined) return visible;
        const others = visible.filter(candidate => candidate.id !== id);
        return end === "top" ? [row, ...others] : [...others, row];
    });
}

/**
 * A drop, kept as Apple's `DragPlacement` without its crossings: replayed on other rows, the row lands beside the
 * rows it was dropped between (after the one above when it moved down, before the one below when it moved up), else at its index.
 */
function drop(state: RowsEditorState, grab: Grab): RowsEdit {
    const shown = visibleRows(state);
    const above = shown[grab.index - 1]?.id;
    const below = shown[grab.index + 1]?.id;
    const anchors = grab.index > grab.origin ? [{ id: above, offset: 1 }, { id: below, offset: 0 }] : [{ id: below, offset: 0 }, { id: above, offset: 1 }];
    return rows => reorderVisible(rows, visible => {
        const row = visible.find(candidate => candidate.id === grab.id);
        if (row === undefined) return visible;
        const others = visible.filter(candidate => candidate.id !== grab.id);
        const anchor = anchors.map(({ id, offset }) => ({ at: others.findIndex(candidate => candidate.id === id), offset })).find(({ at }) => at >= 0);
        const at = anchor === undefined ? Math.min(grab.index, others.length) : anchor.at + anchor.offset;
        return [...others.slice(0, at), row, ...others.slice(at)];
    });
}

/** Slides a visible row to a visible index. */
function slide(id: string, index: number): RowsEdit {
    return rows => reorderVisible(rows, visible => {
        const from = visible.findIndex(row => row.id === id);
        if (from < 0) return visible;
        const next = [...visible];
        const [row] = next.splice(from, 1);
        if (row !== undefined) next.splice(index, 0, row);
        return next;
    });
}

/** `reorderVisibleSlots`: reorder only the visible rows, so every hidden row keeps its place in the page order. */
function reorderVisible(rows: readonly ProfileSectionSetting[], reorder: (visible: readonly ProfileSectionSetting[]) => readonly ProfileSectionSetting[]): readonly ProfileSectionSetting[] {
    const slots = rows.flatMap((row, index) => row.hidden ? [] : [index]);
    const visible = reorder(slots.map(index => rows[index]).filter(row => row !== undefined));
    const result = [...rows];
    slots.forEach((slot, index) => {
        const row = visible[index];
        if (row !== undefined) result[slot] = row;
    });
    return result;
}

function sameLayout(a: readonly ProfileSectionSetting[], b: readonly ProfileSectionSetting[]): boolean {
    return a.length === b.length && a.every((row, index) => row.id === b[index]?.id && row.hidden === b[index]?.hidden);
}
