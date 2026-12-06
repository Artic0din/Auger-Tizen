import { shownLocale } from "../i18n/format.ts";

/** Apple EpisodeCardCaption and MediaTextFormatting; calendar dates have no UTC conversion. */
export function episodeAirDate(value: string | undefined): string | undefined {
    const raw = value?.trim();
    if (!raw) return undefined;
    const match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
    if (match === null) {
        if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(raw)) return raw;
        const instant = new Date(raw);
        return Number.isNaN(instant.getTime()) ? raw : abbreviatedDate(instant);
    }
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return raw;
    return abbreviatedDate(date);
}

/** Apple's medium DateFormatter, in the shown language; it uses Sep in English, including Australian English. */
function abbreviatedDate(date: Date): string {
    return new Intl.DateTimeFormat(shownLocale(), { dateStyle: "medium" }).formatToParts(date)
        .map(part => part.type === "month" && part.value === "Sept" ? "Sep" : part.value).join("");
}

/** silo-apple DetailDateFormatting.longDate: a Details fact's date in the `.long` style of the shown language, built at local noon so no zone moves the day. */
export function detailDate(value: string): string {
    const [year = 0, month = 1, day = 1] = value.split("-").map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    return new Intl.DateTimeFormat(shownLocale(), { dateStyle: "long" }).format(date);
}
