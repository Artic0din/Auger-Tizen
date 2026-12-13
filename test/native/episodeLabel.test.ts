// Sports episodes by air date (silo-apple 5495cdfc EpisodeLabelTests) and multi-episode videos as one row
// (silo-apple 45978a13 EpisodeRangeTests), through the decoders, the shared label module and every surface that names an episode.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { RequestSpec } from "../../src/api/http.ts";
import { type Card, type Episode, decodeCard, decodeEpisodes, decodeItemDetail, decodeWatchDetail } from "../../src/contracts/v2/catalog.ts";
import { WireError } from "../../src/contracts/v2/wire.ts";
import { SHIPPED_LANGUAGES, setAppLanguage } from "../../src/i18n/language.ts";
import { registerCatalog } from "../../src/i18n/translate.ts";
import { nextEpisode, onDeckPlays } from "../../src/player/nextEpisode.ts";
import { episodeTag } from "../../src/player/playerScreen.ts";
import { episodeLabel, playChoices } from "../../src/ui/browseModel.ts";
import { homeCaption, marqueeMeta } from "../../src/ui/cardPresentation.ts";
import { episodeAirDate } from "../../src/ui/episodeCaption.ts";
import { datedSeriesName, episodeCode, episodeParts, episodeText, foldsEpisode, isMultiEpisode, isNamedByDate, partsDiffer, railTitle, rangeCountText, rowFor, tabbedPart, tabbedParts } from "../../src/ui/episodeLabel.ts";
import { choiceFromCard, choiceFromEpisode, lobbyItemFromDetail } from "../../src/ui/watchPartyChoice.ts";

const DATE = episodeAirDate("2026-11-20")!;
const catalog = (tag: string): Record<string, string> =>
    JSON.parse(readFileSync(new URL(`../../src/i18n/catalog/${tag}.json`, import.meta.url), "utf8")) as Record<string, string>;
const fixture = (name: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../src/contracts/v2/fixtures/${name}.json`, import.meta.url), "utf8")) as Record<string, unknown>;

function episode(extra: Record<string, unknown> = {}): Episode {
    return decodeEpisodes({ items: [{ content_id: "e4", season_number: 1, episode_number: 4, title: "Aliens of London (1)", overview: "First.", runtime: 45, ...extra }] })[0]!;
}
const range = (extra: Record<string, unknown> = {}): Episode => episode({ episode_number_end: 5, spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "World War Three (2)", overview: "Second." }], ...extra });

test("decoders read episode labels, air dates and episode ranges only when the server sends them", () => {
    const card = decodeCard({ content_id: "ep", type: "episode", title: "Lakers vs Celtics", episode_labels: "air_date", air_date: "2026-11-20" }, "card");
    assert.equal(card.episodeLabels, "air_date");
    assert.equal(card.airDate, "2026-11-20");
    assert.equal("episodeLabels" in decodeCard({ content_id: "ep", type: "episode", title: "Pilot" }, "card"), false, "an older server adds no keys");
    const row = range();
    assert.equal(row.episodeNumberEnd, 5);
    assert.deepEqual(row.spannedEpisodes, [{ id: "e5", episodeNumber: 5, title: "World War Three (2)", overview: "Second." }]);
    assert.equal("episodeNumberEnd" in episode(), false);
    assert.equal("spannedEpisodes" in episode({ spanned_episodes: [] }), false, "an empty list folds nothing");
    assert.deepEqual(episode({ spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "", machine_translated_fields: ["overview"] }] }).spannedEpisodes, [{ id: "e5", episodeNumber: 5, title: "", machineTranslatedFields: ["overview"] }]);
    assert.throws(() => episode({ spanned_episodes: [{ content_id: "", episode_number: 5, title: "x" }] }), WireError);
    assert.throws(() => episode({ spanned_episodes: [{ content_id: "e5", title: "x" }] }), WireError);
    const watch = decodeWatchDetail({ content_id: "ep", type: "episode", title: "Game", episode_labels: "air_date", air_date: "2026-11-20", versions: [] });
    assert.deepEqual([watch.episodeLabels, watch.airDate], ["air_date", "2026-11-20"]);
    assert.equal(decodeItemDetail({ ...fixture("get_catalog_item_ok"), episode_labels: "air_date" }).episodeLabels, "air_date");
    assert.equal("episodeLabels" in decodeItemDetail(fixture("get_catalog_item_ok")), false);
});

test("a date-labeled series names a dated episode by its air date; every other episode keeps its code", () => {
    const dated = { labels: "air_date", airDate: "2026-11-20" };
    assert.equal(episodeText(2026, 296, "paddedTag", dated), DATE);
    assert.equal(episodeText(1, 2, "paddedTag", { airDate: "2026-11-20" }), "S01E02");
    assert.equal(episodeText(2026, 296, "paddedTag", { labels: "air_date" }), "S2026E296", "an undated episode keeps its numbers");
    assert.equal(episodeText(1, 2, "paddedTag", { labels: "episode_number", airDate: "2026-11-20" }), "S01E02", "an unknown label keeps the numbers");
    assert.equal(isNamedByDate("air_date", "2026-11-20"), true);
    assert.equal(isNamedByDate("air_date", undefined), false);
    assert.equal(datedSeriesName("Lakers vs Celtics", 2026, 296, "paddedTag", dated), "Lakers vs Celtics");
    assert.equal(datedSeriesName("  ", 2026, 296, "paddedTag", dated), DATE);
    assert.equal(datedSeriesName("Lakers vs Celtics", 2026, 296, "paddedTag", { airDate: "2026-11-20" }), undefined);
});

test("a multi-episode video names its whole range in every code style", () => {
    assert.equal(episodeCode(1, 4, "dotted", 5), "S1·E4–E5");
    assert.equal(episodeCode(1, 4, "paddedTag", 5), "S01E04–E05");
    assert.equal(episodeCode(1, 4, "caption", 5), "S1·E4–E5");
    assert.equal(episodeCode(1, 4, "colon", 5), "S1·E4–E5");
    assert.equal(episodeCode(1, 4, "spoken", 5), "Season 1, Episodes 4 to 5");
    assert.equal(episodeCode(1, 4, "spaced", 5), "S1 E4", "the spaced style has no range form");
    assert.equal(episodeCode(1, 4, "dotted", 4), "S1·E4", "an end no later than the start is one episode");
    assert.equal(episodeCode(1, 4, "colon"), "S1:E4");
    assert.equal(episodeCode(0, 2, "spoken"), "Specials, Episode 2");
    assert.equal(episodeLabel(1, 4), episodeCode(1, 4, "colon"));
    assert.equal(episodeLabel(0, 2), episodeCode(0, 2, "colon"));
    assert.equal(episodeLabel(undefined, 2), undefined);
    assert.equal(episodeLabel(1, undefined), undefined);
    // German uses S#:F# for the colon eyebrow; English string assembly would still look like S#:E#.
    registerCatalog("de", catalog("de"));
    setAppLanguage("de", SHIPPED_LANGUAGES, ["en-AU"]);
    try {
        assert.equal(episodeLabel(1, 4), "S1:F4");
        assert.equal(episodeLabel(1, 4), episodeCode(1, 4, "colon"));
    } finally {
        setAppLanguage(null);
    }
});

test("rows: range, count, parts and the row that plays a folded episode", () => {
    const row = range();
    assert.equal(isMultiEpisode(row), true);
    assert.equal(isMultiEpisode(episode()), false);
    assert.equal(rangeCountText(row), "2 episodes");
    assert.equal(rangeCountText(episode()), undefined);
    assert.deepEqual(episodeParts(row).map(part => part.id), ["e4", "e5"]);
    assert.equal(foldsEpisode(row, "e5"), true);
    assert.equal(foldsEpisode(row, "e4"), false, "the row's own episode is not folded");
    const rows = [row, episode({ content_id: "e6", episode_number: 6 })];
    assert.equal(rowFor(rows, "e5")?.id, "e4");
    assert.equal(rowFor(rows, "e4")?.id, "e4");
    assert.equal(rowFor(rows, "e6")?.id, "e6");
    assert.equal(rowFor(rows, "e7"), undefined);
});

test("episode cards read the padded range code and the first episode's title; a dated series leads with the title", () => {
    assert.equal(railTitle(range(), undefined), "S01E04–E05 · Aliens of London (1)");
    assert.equal(railTitle(episode(), undefined), "S01E04 · Aliens of London (1)");
    assert.equal(railTitle(range(), "air_date"), "Aliens of London (1)");
    assert.equal(railTitle(episode({ title: "", air_date: "2026-11-20" }), "air_date"), DATE, "an untitled game shows its date");
    assert.equal(railTitle(range({ title: "" }), "air_date"), "S01E04–E05", "untitled and undated keeps the range");
    assert.equal(railTitle(episode({ title: " " }), undefined), "S01E04");
});

test("episode tabs show only when the parts' descriptions differ, and each keeps its own AI marker", () => {
    const differing = range({ spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "B", overview: "Second.", machine_translated_fields: ["overview"] }] });
    assert.deepEqual(tabbedParts(differing)?.map(part => part.id), ["e4", "e5"]);
    assert.equal(tabbedPart(differing, "e5")?.id, "e5");
    assert.equal(tabbedPart(differing, undefined)?.id, "e4");
    assert.equal(tabbedPart(differing, "elsewhere")?.id, "e4", "another row's choice opens on the first tab");
    assert.deepEqual(tabbedPart(differing, "e5")?.machineTranslatedFields, ["overview"]);
    assert.equal(tabbedPart(differing, "e4")?.machineTranslatedFields, undefined);
    assert.equal(tabbedParts(range({ spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "B", overview: " First. " }] })), undefined);
    assert.equal(tabbedParts(episode()), undefined);
    assert.equal(partsDiffer([undefined, ""]), false);
    assert.equal(partsDiffer([undefined, "Second."]), true);
});

test("Home cards and the marquee name a sports episode by its air date", () => {
    const game: Card = { id: "ep", type: "episode", title: "Lakers vs Celtics", year: 2026, posterUrl: undefined, seriesId: "s", seriesTitle: "NBA", seasonNumber: 2026, episodeNumber: 296, episodeLabels: "air_date", airDate: "2026-11-20" };
    assert.deepEqual(homeCaption(game, false), { title: "NBA", line: `${DATE} · Lakers vs Celtics` });
    assert.deepEqual(marqueeMeta(game, false).lead, [DATE, "Lakers vs Celtics"]);
    const { episodeLabels: _labels, ...numbered } = game;
    assert.deepEqual(homeCaption(numbered, false), { title: "NBA", line: "S2026E296 · Lakers vs Celtics" });
    assert.deepEqual(marqueeMeta(numbered, false).lead, ["S2026 E296", "Lakers vs Celtics"]);
});

test("the player footer and Info pane name a sports episode by its air date", () => {
    assert.equal(episodeTag(2026, 296, "air_date", "2026-11-20"), DATE);
    assert.equal(episodeTag(2026, 296, undefined, "2026-11-20"), "S2026 · E296");
    assert.equal(episodeTag(2026, 296, "air_date", undefined), "S2026 · E296");
    assert.equal(episodeTag(2026, undefined, "air_date", "2026-11-20"), "S2026", "a missing number keeps the short fallback");
});

test("an episode played from its own page carries a date-labeled series' labels to the player", () => {
    const base = decodeItemDetail({ ...fixture("get_catalog_item_ok"), type: "episode", series_title: "NBA", season_number: 2026, episode_number: 296, air_date: "2026-11-20" });
    const dated = playChoices({ ...base, episodeLabels: "air_date" })?.fromStart;
    assert.equal(dated?.episodeLabels, "air_date");
    assert.equal(dated?.airDate, "2026-11-20");
    const numbered = playChoices(base)?.fromStart;
    assert.equal(numbered !== undefined && "episodeLabels" in numbered, false);
    assert.equal(numbered !== undefined && "airDate" in numbered, false, "a numbered episode's request is unchanged");
});

const SERIES = "series";
const seasonsPath = `/catalog/series/${SERIES}/seasons`;
const seasonPath = (season: number): string => `/catalog/series/${SERIES}/seasons/${season}/episodes`;
const watchPath = (id: string): string => `/watch/${encodeURIComponent(id)}`;
const watch = (id: string, number: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ content_id: id, type: "episode", title: `Title ${id}`, series_id: SERIES, season_number: 1, episode_number: number, user_data: { played: false }, versions: [{ file_id: `file-${id}`, duration_seconds: 2500 }], ...extra });

function reader(data: Map<string, unknown>): { reads: string[]; read: <T>(spec: RequestSpec<T>) => Promise<T> } {
    const reads: string[] = [];
    return { reads, async read<T>(spec: RequestSpec<T>): Promise<T> {
        const path = spec.path.split("?")[0] ?? "";
        reads.push(path);
        const body = data.get(path);
        assert.ok(body !== undefined, `unexpected read ${path}`);
        return spec.decode(body);
    } };
}

test("Up Next after a folded episode skips the rest of its video, and names the next row's range and labels", async () => {
    const data = new Map<string, unknown>([
        // E5 plays the E4–E5 file, so the season list has no row of its own for it.
        [watchPath("e5"), watch("e5", 5, { episode_labels: "air_date", air_date: "2026-11-19", versions: [{ file_id: "file-e4", duration_seconds: 5000 }] })],
        [seasonsPath, { items: [{ content_id: "s1", season_number: 1, title: "Season 1", episode_count: 4 }] }],
        [seasonPath(1), { items: [
            { content_id: "e4", season_number: 1, episode_number: 4, title: "Four", runtime: 90, files: [{ file_id: "file-e4" }], episode_number_end: 5, spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "Five" }] },
            { content_id: "e6", season_number: 1, episode_number: 6, title: "Six", air_date: "2026-11-20", runtime: 90, files: [{ file_id: "file-e6" }], episode_number_end: 7, spanned_episodes: [{ content_id: "e7", episode_number: 7, title: "Seven" }] },
        ] }],
        [watchPath("e6"), watch("e6", 6)],
    ]);
    const r = reader(data);
    const next = await nextEpisode(r.read, "e5", "file-e4");
    assert.equal(next?.contentId, "e6");
    assert.equal(next?.episodeNumberEnd, 7);
    assert.equal(next?.episodeLabels, "air_date", "the series' labels come from the playing episode's watch detail");
    assert.equal(next?.airDate, "2026-11-20", "the next row's own air date");
    assert.deepEqual(r.reads, [watchPath("e5"), seasonsPath, seasonPath(1), watchPath("e6")], "one read per step, no extra lookups");
});

test("Up Next after a multi-episode row's first episode skips the episodes its video already played", async () => {
    const data = new Map<string, unknown>([
        // The file carries no range of its own; the row's end still covers E5.
        [watchPath("e4"), watch("e4", 4)],
        [seasonsPath, { items: [{ content_id: "s1", season_number: 1, title: "Season 1", episode_count: 3 }] }],
        [seasonPath(1), { items: [
            { content_id: "e4", season_number: 1, episode_number: 4, title: "Four", runtime: 90, files: [{ file_id: "file-e4" }], episode_number_end: 5, spanned_episodes: [{ content_id: "e5", episode_number: 5, title: "Five" }] },
            { content_id: "e6", season_number: 1, episode_number: 6, title: "Six", runtime: 45, files: [{ file_id: "file-e6" }] },
        ] }],
        [watchPath("e6"), watch("e6", 6)],
    ]);
    const next = await nextEpisode(reader(data).read, "e4", "file-e4");
    assert.equal(next?.contentId, "e6");
    assert.equal(next !== undefined && "episodeNumberEnd" in next, false);
    assert.equal(next !== undefined && "episodeLabels" in next, false);
});

test("On Deck carries a date-labeled card's labels and air date, and nothing for a numbered one", async () => {
    const card = (id: string, extra: Record<string, unknown>): Record<string, unknown> => ({ content_id: id, type: "episode", title: id, series_id: `series-${id}`, series_title: "League", season_number: 2026, episode_number: 296, ...extra });
    const data = new Map<string, unknown>([
        [watchPath("playing"), { content_id: "playing", type: "movie", title: "Playing", versions: [] }],
        ["/home/sections", { sections: [{ id: "continue_watching", section_type: "continue_watching", title: "Continue Watching", items: [
            card("game", { episode_labels: "air_date", air_date: "2026-11-20" }),
            card("pilot", { air_date: "2026-11-20" }),
        ] }] }],
        [watchPath("game"), watch("game", 296, { season_number: 2026 })],
        [watchPath("pilot"), watch("pilot", 296, { season_number: 2026 })],
    ]);
    const [game, pilot] = await onDeckPlays(reader(data).read, "playing");
    assert.equal(game?.contentId, "game");
    assert.equal(game?.episodeLabels, "air_date");
    assert.equal(game?.airDate, "2026-11-20");
    assert.equal(pilot?.contentId, "pilot");
    assert.equal(pilot !== undefined && ("episodeLabels" in pilot || "airDate" in pilot), false, "a numbered card's request is unchanged");
});

test("Watch Party lines name a sports game by date and a multi-episode video by its range", () => {
    const series: Card = { id: "s", type: "series", title: "NBA", year: 2026, posterUrl: undefined, seriesId: undefined, seriesTitle: undefined, seasonNumber: undefined, episodeNumber: undefined, episodeLabels: "air_date" };
    const game = episode({ title: "Lakers vs Celtics", air_date: "2026-11-20" });
    assert.equal(choiceFromEpisode(series, game).subtitle(), `${DATE} · Lakers vs Celtics`);
    assert.equal(choiceFromEpisode(series, game).lobby.subtitle(), `NBA · ${DATE}`);
    const { episodeLabels: _labels, ...numbered } = series;
    assert.equal(choiceFromEpisode(numbered, range()).subtitle(), "S1·E4–E5 · Aliens of London (1)");
    assert.equal(choiceFromEpisode(numbered, range()).lobby.subtitle(), "NBA · S1·E4–E5");
    assert.equal(choiceFromEpisode(numbered, episode()).subtitle(), "S1 · E4 · Aliens of London (1)");
    const card: Card = { id: "ep", type: "episode", title: "Lakers vs Celtics", year: 2026, posterUrl: undefined, seriesId: "s", seriesTitle: "NBA", seasonNumber: 2026, episodeNumber: 296, episodeLabels: "air_date", airDate: "2026-11-20" };
    assert.equal(choiceFromCard(card).subtitle(), `${DATE} · Lakers vs Celtics`);
    const detail = decodeItemDetail({ ...fixture("get_catalog_item_ok"), type: "episode", series_title: "NBA", season_number: 2026, episode_number: 296, air_date: "2026-11-20", episode_labels: "air_date" });
    assert.equal(lobbyItemFromDetail(detail).subtitle(), `NBA · ${DATE}`);
});
