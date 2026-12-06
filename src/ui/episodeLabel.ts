// How an episode is named wherever its season and episode numbers would show, and the episode range a
// multi-episode video plays. Ported (AGPL-3.0-or-later) from silo-apple:
// - 5495cdfc4a15067c54137c3df11450686147eff7 iosApp/iosApp/Shared/EpisodeLabel.swift (sports episodes by air date)
// - 45978a13a58fe1d1f11f394fc53cd5d19193f8a1 Shared/EpisodeLabel.swift ranges and Screens/Detail/EpisodeRange.swift
//
// A series the server marks `episode_labels: "air_date"` has synthetic numbers (a sports league numbered S2026E296), so a
// dated episode is named by its air date; the numbers still sort the episodes and drive next-up and playback. A row whose
// video holds several episodes (S01E04-E05) carries `episodeNumberEnd` and the later episodes in `spannedEpisodes`.

import type { Episode, SpannedEpisode } from "../contracts/v2/catalog.ts";
import { integerText } from "../i18n/numbers.ts";
import { translate } from "../i18n/translate.ts";
import { episodeAirDate } from "./episodeDate.ts";

/** The ways a code is written: "S01E02" (padded tag), "S1 · E2" (caption), "S1·E2" (dotted), "S1:E2" (colon), "S1 E2" (spaced), "Season 1, Episode 2" (spoken). */
export type EpisodeCodeStyle = "paddedTag" | "caption" | "dotted" | "colon" | "spaced" | "spoken";

export interface EpisodeLabelSource {
    /** The last episode a multi-episode video plays. */
    readonly end?: number | undefined;
    readonly labels?: string | undefined;
    readonly airDate?: string | undefined;
}

/** EpisodeLabel.labelsByAirDate: "air_date" is the only value; absent or unknown keeps the numbers. */
export function labelsByAirDate(labels: string | undefined): boolean {
    return labels === "air_date";
}

/** EpisodeLabel.airDate: the medium date that names an episode of a date-labeled series; undefined when it uses numbers or is undated. */
export function airDateLabel(labels: string | undefined, airDate: string | undefined): string | undefined {
    return labelsByAirDate(labels) ? episodeAirDate(airDate) : undefined;
}

/** EpisodeLabel.isNamedByDate: a page that shows the air date elsewhere then drops its season and episode line. */
export function isNamedByDate(labels: string | undefined, airDate: string | undefined): boolean {
    return airDateLabel(labels, airDate) !== undefined;
}

const padded = (value: number): string => String(value).padStart(2, "0");

/**
 * EpisodeLabel.code: the season and episode code in `style`, whatever the series' labels. A later `end` names the range:
 * "S01E04–E05" (padded tag), "S1·E4–E5" (dotted, and caption and colon, which have no range form of their own),
 * "Season 1, Episodes 4 to 5" (spoken); the spaced style names the first episode alone. Code digits stay ASCII (D78).
 */
export function episodeCode(season: number, episode: number, style: EpisodeCodeStyle = "paddedTag", end?: number): string {
    if (end !== undefined && end > episode) {
        if (style === "paddedTag") return translate("catalog.episodeRangeTag", { season: padded(season), start: padded(episode), end: padded(end) });
        if (style === "spoken") return translate("detail.episodeRangeSpoken", { season: integerText(season), start: integerText(episode), end: integerText(end) });
        if (style !== "spaced") return translate("detail.episodeRangeCode", { season: String(season), start: String(episode), end: String(end) });
    }
    const code = { season: String(season), episode: String(episode) };
    switch (style) {
        case "paddedTag": return translate("catalog.episodeTag", { season: padded(season), episode: padded(episode) });
        case "caption": return translate("catalog.episodeCaption", code);
        case "dotted": return translate("detail.episodeCode", code);
        case "colon": return translate("player.eyebrow.episode", code);
        case "spaced": return translate("home.seasonEpisode", code);
        case "spoken": return [season === 0 ? translate("detail.specials") : translate("detail.season", { number: integerText(season) }), translate("detail.episode", { number: integerText(episode) })].join(", ");
    }
}

/** EpisodeLabel.text: the air date of a dated episode of a date-labeled series, else its code (a range when `end` is later). */
export function episodeText(season: number, episode: number, style: EpisodeCodeStyle, source: EpisodeLabelSource = {}): string {
    return airDateLabel(source.labels, source.airDate) ?? episodeCode(season, episode, style, source.end);
}

/**
 * EpisodeLabel.datedSeriesName: how a list names an episode of a date-labeled series, whose air date sits on another line:
 * its title (the matchup), else its date, else its code. Undefined for a numbered series, which keeps "S01E02 · Title".
 */
export function datedSeriesName(title: string | undefined, season: number, episode: number, style: EpisodeCodeStyle, source: EpisodeLabelSource): string | undefined {
    if (!labelsByAirDate(source.labels)) return undefined;
    const trimmed = title?.trim();
    return trimmed ? trimmed : episodeText(season, episode, style, source);
}

/** EpisodeCardCaption.railTitle: "S01E02 · Pilot" ("S01E04–E05 · Title" for a multi-episode video); a date-labeled series leads with the title. */
export function railTitle(episode: Episode, labels: string | undefined): string {
    const source = { end: episode.episodeNumberEnd, labels, airDate: episode.airDate };
    const dated = datedSeriesName(episode.title, episode.seasonNumber, episode.episodeNumber, "paddedTag", source);
    if (dated !== undefined) return dated;
    const code = episodeCode(episode.seasonNumber, episode.episodeNumber, "paddedTag", episode.episodeNumberEnd);
    const title = episode.title.trim();
    return title === "" ? code : translate("detail.episodeCard.title", { code, title });
}

/** One episode a multi-episode video plays: the row's own first, then each folded one (EpisodePart). */
export interface EpisodePart {
    readonly id: string;
    readonly episodeNumber: number;
    readonly title: string;
    readonly overview?: string | undefined;
    readonly pendingTranslationLanguage?: string | undefined;
    readonly machineTranslatedFields?: readonly string[] | undefined;
}

type RangeRow = Pick<Episode, "id" | "episodeNumber" | "title" | "overview" | "pendingTranslationLanguage" | "machineTranslatedFields" | "episodeNumberEnd" | "spannedEpisodes">;

/** EpisodeListItem.isMultiEpisode: the row's video holds several episodes. */
export function isMultiEpisode(row: { readonly episodeNumber: number; readonly episodeNumberEnd?: number | undefined }): boolean {
    return (row.episodeNumberEnd ?? row.episodeNumber) > row.episodeNumber;
}

/** EpisodeListItem.rangeCountText: "2 episodes"; undefined for a single episode. */
export function rangeCountText(row: Pick<Episode, "episodeNumber" | "episodeNumberEnd" | "spannedEpisodes">): string | undefined {
    if (!isMultiEpisode(row)) return undefined;
    const count = row.spannedEpisodes !== undefined && row.spannedEpisodes.length > 0
        ? 1 + row.spannedEpisodes.length
        : (row.episodeNumberEnd ?? row.episodeNumber) - row.episodeNumber + 1;
    return translate("detail.episodeRangeCount", { count });
}

/** EpisodeListItem.parts: the row's own episode, then the folded ones, in order. */
export function episodeParts(row: RangeRow): EpisodePart[] {
    const own: EpisodePart = { id: row.id, episodeNumber: row.episodeNumber, title: row.title, overview: row.overview, pendingTranslationLanguage: row.pendingTranslationLanguage, machineTranslatedFields: row.machineTranslatedFields };
    return [own, ...(row.spannedEpisodes ?? []).map((part: SpannedEpisode): EpisodePart => ({ id: part.id, episodeNumber: part.episodeNumber, title: part.title, overview: part.overview, pendingTranslationLanguage: part.pendingTranslationLanguage, machineTranslatedFields: part.machineTranslatedFields }))];
}

/** EpisodeRange.partsDiffer: the trimmed descriptions differ, so the page offers a tab per episode. */
export function partsDiffer(overviews: readonly (string | undefined)[]): boolean {
    const trimmed = overviews.map(overview => overview?.trim() ?? "");
    return trimmed.slice(1).some(overview => overview !== trimmed[0]);
}

/** EpisodeListItem.tabbedParts: the episode tabs when the parts' descriptions differ; undefined shows the row's own description alone. */
export function tabbedParts(row: RangeRow): EpisodePart[] | undefined {
    const parts = episodeParts(row);
    return parts.length > 1 && partsDiffer(parts.map(part => part.overview)) ? parts : undefined;
}

/** EpisodeListItem.tabbedPart(selectedId:): the chosen tab, else the first; undefined without tabs. */
export function tabbedPart(row: RangeRow, selectedId: string | undefined): EpisodePart | undefined {
    const parts = tabbedParts(row);
    return parts?.find(part => part.id === selectedId) ?? parts?.[0];
}

/** EpisodeListItem.folds: `id` is one of the later episodes the row's video plays, not the row's own. */
export function foldsEpisode(row: Pick<Episode, "spannedEpisodes">, id: string): boolean {
    return row.spannedEpisodes?.some(part => part.id === id) === true;
}

/** Array.row(for:): the row for `id`, its own or the multi-episode row that plays it (E16 of E15–E16). */
export function rowFor<T extends Pick<Episode, "id" | "spannedEpisodes">>(rows: readonly T[], id: string): T | undefined {
    return rows.find(row => row.id === id) ?? rows.find(row => foldsEpisode(row, id));
}
