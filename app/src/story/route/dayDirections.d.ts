import type { Chapter, Coordinates, StoryPackage } from "../../features/story/engine/types";

export const WALKING_LIMIT_KM: number;

export interface DayStop {
  id: string;
  query: string;
  point: Coordinates | null;
}

export function dayStops(chapter: Chapter, storyPackage: StoryPackage): DayStop[];
export function storyAccommodationOrigin(storyPackage: StoryPackage): { query: string; point: Coordinates | null } | null;
export function buildDayDirectionsUrl(chapter: Chapter | null | undefined, storyPackage: StoryPackage): string | null;
