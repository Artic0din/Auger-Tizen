// The title page's star rating with no DOM, so tests drive it directly: the score math (silo-apple c4cbdeb4
// Components/Ratings/RatingScore.swift) and what each remote press does to it (tvOS/Screens/Detail/TVRatingEditor.swift).
import { shownLocale } from "../i18n/numbers.ts";

/**
 * A score is the server's scale: 1 to 10, stars times two, so 7 is 3.5 stars.
 * 0 is a draft with no stars, which saves as no rating; the server never receives it.
 */
export const RATING_MAX = 10;
export const RATING_STARS = 5;
/** Where a draft starts on an unrated title: three stars. */
export const UNRATED_DRAFT = 6;

export type StarFill = "empty" | "half" | "full";
export type RatingStep = "up" | "down";
export type RatingWrite = { readonly kind: "set"; readonly score: number } | { readonly kind: "remove" };
export type RatingMessage = { readonly kind: "saved"; readonly score: number } | { readonly kind: "removed" };
export type RatingHint = { readonly kind: "editing"; readonly isSeries: boolean } | { readonly kind: "editingNone" } | { readonly kind: "saved"; readonly isSeries: boolean } | { readonly kind: "removed" };

export function clampScore(value: number): number { return Math.min(Math.max(value, 0), RATING_MAX); }

/** How much of star `index` (0 is the leading star) `score` fills. */
export function starFill(score: number, index: number): StarFill {
    const halves = score - index * 2;
    return halves >= 2 ? "full" : halves === 1 ? "half" : "empty";
}

const formats = new Map<string, Intl.NumberFormat>();
/** The stars as text, "4" or "4.5", in the shown language's digits and decimal separator ("4,5" in German). */
export function starsText(score: number, locale: string = shownLocale()): string {
    let format = formats.get(locale);
    if (format === undefined) formats.set(locale, format = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: 1 }));
    return format.format(score / 2);
}

/**
 * The star button's rules. Idle, Select opens editing with a draft: the rating, or three stars when there is none.
 * Editing, a step moves the draft half a star between none and five, Select saves it, and Back or losing focus
 * throws it away. A save or removal leaves a message until its timer runs out or the server turns the change down.
 */
export class RatingEditor {
    private current: number | undefined;
    private shown: RatingMessage | undefined;
    private generation = 0;

    get draft(): number | undefined { return this.current; }
    get editing(): boolean { return this.current !== undefined; }
    get message(): RatingMessage | undefined { return this.shown; }
    get messageGeneration(): number { return this.generation; }

    /** Select: opens editing when idle, saves when editing. Undefined means nothing to send. */
    select(rating: number): RatingWrite | undefined {
        const draft = this.current;
        if (draft === undefined) {
            this.current = rating > 0 ? rating : UNRATED_DRAFT;
            this.shown = undefined;
            return undefined;
        }
        this.current = undefined;
        if (draft > 0) {
            this.show({ kind: "saved", score: draft });
            return draft === rating ? undefined : { kind: "set", score: draft };
        }
        if (rating === 0) return undefined;
        this.show({ kind: "removed" });
        return { kind: "remove" };
    }

    /** Left or Right while editing; `up` is toward five stars whichever way the layout runs. Ignored when idle. */
    step(step: RatingStep): void {
        if (this.current !== undefined) this.current = clampScore(this.current + (step === "up" ? 1 : -1));
    }

    /** Back. Returns whether the press was used, so an idle Back still leaves the page. */
    cancel(): boolean {
        if (this.current === undefined) return false;
        this.current = undefined;
        return true;
    }

    expireMessage(generation: number): void {
        if (generation === this.generation) this.shown = undefined;
    }

    /** The page's rating changed. A message that no longer matches it was for a change the server turned down. */
    ratingChanged(rating: number): void {
        if (this.shown?.kind === "saved" && this.shown.score !== rating || this.shown?.kind === "removed" && rating > 0) this.shown = undefined;
    }

    /** The line under the action row: only editing and its outcome show one. */
    hint(isSeries: boolean): RatingHint | undefined {
        if (this.current !== undefined) return this.current > 0 ? { kind: "editing", isSeries } : { kind: "editingNone" };
        if (this.shown === undefined) return undefined;
        return this.shown.kind === "saved" ? { kind: "saved", isSeries } : { kind: "removed" };
    }

    private show(message: RatingMessage): void {
        this.shown = message;
        this.generation++;
    }
}
