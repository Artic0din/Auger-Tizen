import { runtimeText } from "./cardPresentation.ts";
export { detailDate, episodeAirDate } from "./episodeDate.ts";

export function episodeRuntime(minutes: number): string | undefined {
    return runtimeText(minutes);
}
