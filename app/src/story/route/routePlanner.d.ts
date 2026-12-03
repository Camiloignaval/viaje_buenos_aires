import type { Activity, Chapter, Coordinates, Place, StoryPackage } from "../../features/story/engine/types";

export type PlacesIndex = Map<string, Place>;

export interface RouteOptions {
  start?: Coordinates | null;
  end?: Coordinates | null;
  places?: PlacesIndex;
}

export interface DayOrderResult {
  order: string[];
  beforeKm: number;
  afterKm: number;
  changed: boolean;
}

export interface ChapterRouteReport {
  chapterId: string;
  title: string;
  date?: string;
  locatable: number;
  missingCoordinates: string[];
  beforeKm: number;
  afterKm: number;
  savingsKm: number;
  savingsRatio: number;
  order: string[];
  suggestion: string | null;
}

export interface RouteWarning {
  chapterId: string;
  title: string;
  beforeKm: number;
  afterKm: number;
  savingsKm: number;
  order: string[];
  message: string;
}

export interface AnalyzeOptions {
  start?: Coordinates | null;
  minSavingsRatio?: number;
  minSavingsKm?: number;
}

export function normalizeCoordinates(value: unknown): Coordinates | null;
export function haversineKm(a: Coordinates, b: Coordinates): number;
export function placesIndex(storyPackage: StoryPackage | null | undefined): PlacesIndex;
export function activityCoordinates(activity: Activity, places?: PlacesIndex): Coordinates | null;
export function isFixedActivity(activity: Activity): boolean;
export function isAnchoredActivity(activity: Activity): boolean;
export function dayRouteKm(activities: readonly Activity[], options?: RouteOptions): number;
export function optimizeDayOrder(activities: readonly Activity[], options?: RouteOptions): DayOrderResult;
export function applyDayOrder<T extends Chapter>(chapter: T, order: readonly string[]): T;
export function tripStartPoint(trip: unknown): Coordinates | null;
export function analyzeStoryRoutes(storyPackage: StoryPackage, options?: AnalyzeOptions): ChapterRouteReport[];
export function storyRouteWarnings(storyPackage: StoryPackage, options?: AnalyzeOptions): RouteWarning[];
