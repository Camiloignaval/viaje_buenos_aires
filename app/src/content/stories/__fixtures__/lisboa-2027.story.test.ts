// Prueba de punta a punta del pedido editorial: lisboa-2027.story.json es lo que
// una IA devolvió siguiendo el prompt real de lisboa-2027.trip.js (la mitad
// backend —brief, prompt, compatibilidad— vive en lisboa-2027.prompt.test.js).
// Si el prompt y el motor se desalinean, falla.
import { describe, expect, it } from "vitest";
import promptTemplate from "../../../../documentacion/STORY_PROMPT_TEMPLATE.md?raw";
import { loadStoryPackage as loadServerStoryPackage } from "@/story/storyPackage/storyPackage.js";
import { analyzeStoryRoutes, storyRouteWarnings, tripStartPoint } from "@/story/route/routePlanner.js";
import { buildDayDirectionsUrl } from "@/story/route/dayDirections.js";
import { loadStoryPackage } from "@/features/story/engine/storyPackage";
import { getStoryView, StoryMode } from "@/features/story/engine/storyEngine";
import { ChapterStatus } from "@/features/story/engine/types";
import type { StoryPackage } from "@/features/story/engine/types";
import { resolveChapterContent } from "@/features/story/engine/chapterContent";
import { runHealthCheck } from "@/features/story/health/healthCheck";
import { getPreparationGroups } from "@/features/experience/lib/preparations";
import raw from "./lisboa-2027.story.json";
import { LISBOA_2027_TRIP_INPUT } from "./lisboa-2027.trip.js";

const TZ = "Europe/Lisbon";
// El prompt tal como está versionado (storyRequests.test.js lo mantiene idéntico
// al que arma buildStoryPrompt).
const trip = {
  accommodation: LISBOA_2027_TRIP_INPUT.accommodation,
  destination: LISBOA_2027_TRIP_INPUT.destination,
};

function viewAt(storyPackage: StoryPackage, now: string) {
  return getStoryView(storyPackage, {
    now,
    timezone: TZ,
    tripStartDateTime: LISBOA_2027_TRIP_INPUT.startDateTime,
  });
}

describe("una historia generada por IA siguiendo el prompt funciona en el motor", () => {
  const prompt = promptTemplate.replace(/\r\n/g, "\n");

  it("respeta el vocabulario que el prompt pide y la voz de Alaia", () => {
    const categories = new Set(["llegada", "traslado", "gastronomía", "cultura", "caminata", "mirador", "pausa", "compras", "noche"]);
    for (const chapter of raw.chapters) {
      for (const activity of chapter.activities) {
        expect(categories.has(activity.category), activity.id).toBe(true);
        expect(activity.timeWindow, activity.id).toMatch(/^\d{2}:\d{2}(–\d{2}:\d{2})?$/);
      }
    }
    expect(prompt).toContain(`"category": una de "llegada", "traslado", "gastronomía", "cultura", "caminata", "mirador", "pausa", "compras", "noche"`);
    const text = JSON.stringify(raw);
    expect(text).not.toMatch(/\bvos\b|imperdible|no te lo puedes perder|null/i);
  });

  it("pasa el validador del servidor y el del cliente", () => {
    expect(() => loadServerStoryPackage(raw)).not.toThrow();
    const storyPackage = loadStoryPackage(raw);
    expect(storyPackage.chapters).toHaveLength(4);
  });

  it("el Health Check no encuentra problemas ni advertencias", () => {
    const report = runHealthCheck(raw);
    expect(report.findings.map((finding) => `${finding.severity} ${finding.code}`)).toEqual([]);
    expect(report.status).toBe("ok");
  });

  it("resuelve la vista antes, durante cada día y después del viaje", () => {
    const storyPackage = loadStoryPackage(raw);

    const before = viewAt(storyPackage, "2027-03-01T10:00:00Z");
    expect(before.currentMode).toBe(StoryMode.PRE_TRIP);
    expect(before.nextUnlock?.chapterId).toBe("chapter-1");

    // Antes de la hora de llegada (11:30 en Lisboa, UTC+0 en marzo).
    expect(viewAt(storyPackage, "2027-03-12T10:00:00Z").currentMode).toBe(StoryMode.PRE_TRIP);

    const days: Array<[string, string]> = [
      ["2027-03-12T12:00:00Z", "chapter-1"],
      ["2027-03-13T09:00:00Z", "chapter-1"],
      ["2027-03-14T09:00:00Z", "chapter-1"],
      ["2027-03-15T09:00:00Z", "chapter-1"],
    ];
    for (const [now, firstOpen] of days) {
      const view = viewAt(storyPackage, now);
      expect(view.currentMode, now).toBe(StoryMode.IN_PROGRESS);
      // Sin cerrar días, el capítulo visible es el primero abierto; el del día también está disponible.
      expect(view.visibleChapter?.id, now).toBe(firstOpen);
      const today = storyPackage.chapters.find((chapter) => now.startsWith(chapter.date ?? ""));
      expect(view.availableChapters, now).toContain(today?.id);
    }

    // Cerrando cada día, el del día siguiente se vuelve el visible.
    const closedThroughDay3 = getStoryView(storyPackage, {
      now: "2027-03-15T09:00:00Z",
      timezone: TZ,
      tripStartDateTime: LISBOA_2027_TRIP_INPUT.startDateTime,
      chapterStatuses: { "chapter-1": "completed", "chapter-2": "completed", "chapter-3": "completed" },
    });
    expect(closedThroughDay3.visibleChapter?.id).toBe("chapter-4");
    expect(closedThroughDay3.specialChapterStatus).toBe(ChapterStatus.LOCKED);

    // Al cerrar el último día, aparece el epílogo (aún con fecha por llegar).
    const allClosed = getStoryView(storyPackage, {
      now: "2027-03-15T20:00:00Z",
      timezone: TZ,
      chapterStatuses: { "chapter-1": "completed", "chapter-2": "completed", "chapter-3": "completed", "chapter-4": "completed" },
    });
    expect(allClosed.currentMode).toBe(StoryMode.EPILOGUE);

    // Después del viaje: modo libro, epílogo abierto por fecha.
    const after = viewAt(storyPackage, "2027-03-16T10:00:00Z");
    expect(after.bookMode).toBe(true);
    expect(after.currentMode).toBe(StoryMode.MEMORY_MODE);
    expect(after.specialChapterStatus).toBe(ChapterStatus.AVAILABLE);
    expect(after.availableChapters).toEqual(["chapter-1", "chapter-2", "chapter-3", "chapter-4"]);
  });

  it("cada capítulo resuelve su contenido: lugares, recuerdos y preparativos visibles", () => {
    const storyPackage = loadStoryPackage(raw);
    for (const chapter of storyPackage.chapters) {
      const content = resolveChapterContent(storyPackage, chapter);
      expect(content.activitiesWithPlaces.length).toBeGreaterThanOrEqual(2);
      for (const { activity, place } of content.activitiesWithPlaces) {
        if (activity.relatedPlaceId) expect(place?.id, activity.id).toBe(activity.relatedPlaceId);
      }
    }
    // Todas las categorías del checklist se muestran en Preparativos.
    const shown = getPreparationGroups(storyPackage).flatMap((group) => group.items).length;
    expect(shown).toBe(storyPackage.checklist?.length);
    // Los prompts de lugar del epílogo tienen de dónde elegir.
    for (const prompt of storyPackage.specialChapter?.prompts ?? []) {
      if (prompt.retrospectiveSource === "place") {
        const category = prompt.sourceCategory as "restaurants" | "cafes";
        expect(storyPackage.placesCatalog?.[category]?.length, prompt.id).toBeGreaterThan(0);
      }
    }
  });

  it("los días son recorridos razonables y el enlace del día sale de las coordenadas", () => {
    const storyPackage = loadStoryPackage(raw);
    const start = tripStartPoint(trip);
    const reports = analyzeStoryRoutes(storyPackage, { start });
    for (const report of reports) {
      expect(report.missingCoordinates, report.chapterId).toEqual([]);
    }
    expect(storyRouteWarnings(storyPackage, { start })).toEqual([]);

    const day3 = new URL(buildDayDirectionsUrl(storyPackage.chapters[2], storyPackage) ?? "");
    expect(day3.searchParams.get("origin")).toBe("38.7148,-9.1405");
    expect(day3.searchParams.get("travelmode")).toBe("walking");
    expect(buildDayDirectionsUrl(storyPackage.specialChapter, storyPackage)).toBeNull();
  });
});
