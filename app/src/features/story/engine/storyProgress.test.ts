import { describe, it, expect } from "vitest";
import {
  calendarDaysBetween,
  countdownAnchorForCalendarDate,
  getStoryProgress,
  narrativeNowFrom,
  ChapterStatus,
} from "./storyProgress";
import type { StoryPackage } from "./types";

function twoChapterPackage(overrides: Record<string, unknown> = {}): StoryPackage {
  return {
    metadata: { travelDates: { start: "2026-07-18", end: "2026-07-19" } },
    unlockRulesDefault: {
      requiresDateReached: true,
      requiresPreviousChapterCompleted: true,
    },
    chapters: [
      {
        id: "chapter-1",
        order: 1,
        title: "Día 1",
        unlockRule: { requiresPreviousChapterCompleted: false },
      },
      { id: "chapter-2", order: 2, title: "Día 2" },
    ],
    ...overrides,
  } as unknown as StoryPackage;
}

describe("getStoryProgress", () => {
  it("un capítulo permanece bloqueado si la fecha todavía no llegó", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, { now: "2026-07-17" });
    expect(progress["chapter-1"]).toBe(ChapterStatus.LOCKED);
  });

  it("trata hoy como el día del viaje aunque la hora sea temprano o tarde", () => {
    const pkg = twoChapterPackage();

    expect(getStoryProgress(pkg, { now: "2026-07-18T00:01:00-04:00" })["chapter-1"]).toBe(
      ChapterStatus.AVAILABLE,
    );
    expect(getStoryProgress(pkg, { now: "2026-07-18T23:59:00-04:00" })["chapter-1"]).toBe(
      ChapterStatus.AVAILABLE,
    );
  });

  it("trata mañana como 1 día calendario pendiente", () => {
    expect(calendarDaysBetween("2026-07-17T23:59:00-04:00", "2026-07-18")).toBe(1);
  });

  it("calcula 8 y 30 días como calendario percibido", () => {
    expect(calendarDaysBetween("2026-07-10T23:59:00-04:00", "2026-07-18")).toBe(8);
    expect(calendarDaysBetween("2026-07-10T00:01:00-04:00", "2026-08-09")).toBe(30);
  });

  it("un capítulo pasa a disponible cuando la fecha llega y el anterior está finalizado", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, {
      now: "2026-07-19",
      chapterStatuses: { "chapter-1": ChapterStatus.COMPLETED },
    });
    expect(progress["chapter-2"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("un capítulo permanece bloqueado si la fecha llegó pero el anterior no está finalizado", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, { now: "2026-07-19" });
    expect(progress["chapter-2"]).toBe(ChapterStatus.LOCKED);
  });

  it("un capítulo Started nunca vuelve a Locked ni a Available", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, {
      now: "2026-07-10",
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.STARTED);
  });

  it("mantiene disponible un viaje iniciado aunque todavía haya capítulos futuros bloqueados", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, {
      now: "2026-07-18T12:00:00-04:00",
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
    expect(progress["chapter-2"]).toBe(ChapterStatus.LOCKED);
  });

  it("permite representar un viaje terminado con todos los capítulos completos", () => {
    const pkg = twoChapterPackage();
    const progress = getStoryProgress(pkg, {
      now: "2026-07-20T12:00:00-04:00",
      chapterStatuses: {
        "chapter-1": ChapterStatus.COMPLETED,
        "chapter-2": ChapterStatus.COMPLETED,
      },
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.COMPLETED);
    expect(progress["chapter-2"]).toBe(ChapterStatus.COMPLETED);
  });

  it("ignora diferencias UTC/local cuando el string trae timezone explícito", () => {
    const pkg = twoChapterPackage();

    expect(getStoryProgress(pkg, { now: "2026-07-18T00:15:00+14:00" })["chapter-1"]).toBe(
      ChapterStatus.AVAILABLE,
    );
    expect(getStoryProgress(pkg, { now: "2026-07-17T23:45:00-10:00" })["chapter-1"]).toBe(
      ChapterStatus.LOCKED,
    );
  });

  it("el anchor del contador devuelve días calendario exactos, no horas restantes", () => {
    const now = "2026-07-10T20:00:00-04:00";
    const anchor = countdownAnchorForCalendarDate("2026-07-18", now);
    const days = Math.ceil((anchor.getTime() - new Date(now).getTime()) / (24 * 60 * 60 * 1000));
    expect(days).toBe(8);
  });

  it("el capítulo especial se desbloquea contra su propia date, no contra travelDates.end", () => {
    const pkg = twoChapterPackage({
      specialChapter: {
        id: "chapter-epilogue",
        order: 3,
        title: "Epílogo",
        date: "2026-07-22",
      },
    });

    const stillLocked = getStoryProgress(pkg, {
      now: "2026-07-20",
      chapterStatuses: {
        "chapter-1": ChapterStatus.COMPLETED,
        "chapter-2": ChapterStatus.COMPLETED,
      },
    });
    expect(stillLocked["chapter-epilogue"]).toBe(ChapterStatus.LOCKED);

    const available = getStoryProgress(pkg, {
      now: "2026-07-22",
      chapterStatuses: {
        "chapter-1": ChapterStatus.COMPLETED,
        "chapter-2": ChapterStatus.COMPLETED,
      },
    });
    expect(available["chapter-epilogue"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("durante el viaje, el capítulo especial de hoy espera a que se cierre el último regular", () => {
    const pkg = twoChapterPackage({
      specialChapter: {
        id: "chapter-epilogue",
        order: 3,
        title: "Epílogo",
        date: "2026-07-19",
      },
    });
    const progress = getStoryProgress(pkg, {
      now: "2026-07-19",
      chapterStatuses: { "chapter-1": ChapterStatus.COMPLETED },
    });
    expect(progress["chapter-epilogue"]).toBe(ChapterStatus.LOCKED);
  });

  it("tras el viaje, el capítulo especial se abre en su fecha aunque nadie haya cerrado el último día", () => {
    const pkg = twoChapterPackage({
      specialChapter: {
        id: "chapter-epilogue",
        order: 3,
        title: "Epílogo",
        date: "2026-07-22",
      },
    });
    const progress = getStoryProgress(pkg, {
      now: "2026-07-22",
      chapterStatuses: { "chapter-1": ChapterStatus.COMPLETED },
    });
    expect(progress["chapter-2"]).toBe(ChapterStatus.AVAILABLE);
    expect(progress["chapter-epilogue"]).toBe(ChapterStatus.AVAILABLE);
  });
});

describe("getStoryProgress — capítulos con fecha pasada nunca quedan atrapados", () => {
  function threeDayPackage(): StoryPackage {
    return twoChapterPackage({
      metadata: { travelDates: { start: "2026-07-18", end: "2026-07-25" } },
      chapters: [
        {
          id: "chapter-1",
          order: 1,
          title: "Día 1",
          unlockRule: { requiresPreviousChapterCompleted: false },
        },
        { id: "chapter-2", order: 2, title: "Día 2" },
        { id: "chapter-3", order: 3, title: "Día 3" },
      ],
    });
  }

  it("un día ya pasado queda disponible aunque el anterior no se haya cerrado", () => {
    const progress = getStoryProgress(threeDayPackage(), {
      now: "2026-07-20",
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-2"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("el día de hoy conserva el orden: espera a que se cierre el anterior", () => {
    const progress = getStoryProgress(threeDayPackage(), {
      now: "2026-07-20",
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-3"]).toBe(ChapterStatus.LOCKED);
  });

  it("evalúa 'ya pasó' en la zona del viaje, no en UTC", () => {
    const pkg = twoChapterPackage({
      metadata: {
        travelDates: { start: "2026-07-18", end: "2026-07-25" },
        experienceTimezone: "America/Argentina/Buenos_Aires",
      },
      chapters: threeDayPackage().chapters,
    });
    // 2026-07-21T01:00Z = 20 de julio, 22:00 en Buenos Aires ⇒ el día 3 es "hoy".
    const progress = getStoryProgress(pkg, {
      now: new Date("2026-07-21T01:00:00Z"),
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-2"]).toBe(ChapterStatus.AVAILABLE);
    expect(progress["chapter-3"]).toBe(ChapterStatus.LOCKED);
  });
});

describe("getStoryProgress — calendario narrativo por viaje", () => {
  function buenosAiresPackage(): StoryPackage {
    return twoChapterPackage({
      metadata: {
        destination: "Buenos Aires",
        title: "Buenos Aires, 2026",
        language: "es",
        travelDates: { start: "2026-07-18", end: "2026-07-19" },
        experienceTimezone: "America/Argentina/Buenos_Aires",
      },
      unlockRulesDefault: {
        requiresDateReached: true,
        requiresPreviousChapterCompleted: true,
        localTime: "07:00",
      },
    });
  }

  it("no abre por la fecha UTC si todavía es la noche anterior en Buenos Aires", () => {
    const progress = getStoryProgress(buenosAiresPackage(), { now: "2026-07-18T02:30:00.000Z" });
    expect(progress["chapter-1"]).toBe(ChapterStatus.LOCKED);
  });

  it("abre a la mañana local del destino aunque el dispositivo siga en horario de Chile", () => {
    const progress = getStoryProgress(buenosAiresPackage(), { now: "2026-07-18T06:30:00-04:00" });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("el Capítulo I (gate de inicio) abre a las 00:00 del día en el destino, sin esperar las 07:00", () => {
    // 06:59 en Buenos Aires del día de inicio (09:59Z). El gate de entrada ya está
    // abierto —a diferencia de los capítulos 2..N— porque el inicio del viaje no
    // hereda el localTime editorial (ver gate de inicio del viaje, abajo).
    expect(getStoryProgress(buenosAiresPackage(), { now: "2026-07-18T09:59:00.000Z" })["chapter-1"])
      .toBe(ChapterStatus.AVAILABLE);
  });

  it("el Capítulo II respeta exactamente el borde de las 07:00 en Argentina", () => {
    const chapterStatuses = { "chapter-1": ChapterStatus.COMPLETED };
    // Día 2 = 2026-07-19. 06:59 BA (09:59Z) → bloqueado; 07:00 BA (10:00Z) → disponible.
    expect(getStoryProgress(buenosAiresPackage(), { now: "2026-07-19T09:59:00.000Z", chapterStatuses })["chapter-2"])
      .toBe(ChapterStatus.LOCKED);
    expect(getStoryProgress(buenosAiresPackage(), { now: "2026-07-19T10:00:00.000Z", chapterStatuses })["chapter-2"])
      .toBe(ChapterStatus.AVAILABLE);
  });

  it("la timezone explícita del Trip prevalece sobre la del package", () => {
    const pkg = buenosAiresPackage();
    pkg.metadata.experienceTimezone = "Asia/Tokyo";
    const progress = getStoryProgress(pkg, {
      now: "2026-07-18T10:00:00.000Z",
      timezone: "America/Argentina/Buenos_Aires",
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("Director Mode interpreta now como pared horaria del destino", () => {
    expect(narrativeNowFrom("2026-07-18T07:00", "America/Argentina/Buenos_Aires")?.toISOString())
      .toBe("2026-07-18T10:00:00.000Z");
    expect(narrativeNowFrom("2026-07-18", "America/Argentina/Buenos_Aires")?.toISOString())
      .toBe("2026-07-18T15:00:00.000Z");
  });

  it("un capítulo iniciado sigue abierto al recargar con otra hora o zona del dispositivo", () => {
    const progress = getStoryProgress(buenosAiresPackage(), {
      now: "2026-07-17T23:00:00-10:00",
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.STARTED);
  });
});

// El Capítulo I es el gate de INICIO del viaje: abre al alcanzarse
// `trip.startDateTime` (instante real del destino), sin heredar el `localTime`
// editorial de las 07:00. Los capítulos 2..N conservan su ritmo diario. La
// llegada física sigue siendo un umbral manual aparte (ver ArrivalThreshold).
describe("getStoryProgress — gate de inicio del viaje (Capítulo I por trip.startDateTime)", () => {
  const TZ = "America/Argentina/Buenos_Aires";

  function tripPackage(): StoryPackage {
    return twoChapterPackage({
      metadata: {
        destination: "Buenos Aires",
        title: "Buenos Aires, 2026",
        language: "es",
        travelDates: { start: "2026-07-18", end: "2026-07-19" },
        experienceTimezone: TZ,
      },
      unlockRulesDefault: {
        requiresDateReached: true,
        requiresPreviousChapterCompleted: true,
        localTime: "07:00",
      },
    });
  }

  it("Caso A: un minuto antes del startDateTime, el Capítulo I sigue bloqueado", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-18T08:59:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.LOCKED);
  });

  it("Caso B: exactamente en el startDateTime, el Capítulo I queda disponible", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-18T09:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("Caso C: viaje iniciado ⇒ Capítulo I accesible y sin marcar llegada (engine no crea la clave de arribo)", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-18T09:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
    // La bienvenida de llegada vive en la sub-clave `chapter-1::arrival`, que solo
    // se marca por confirmación manual — el desbloqueo del capítulo nunca la crea.
    expect(progress["chapter-1::arrival"]).toBeUndefined();
  });

  it("Caso E: sin startDateTime válido, el Capítulo I abre desde las 00:00 del día de inicio (NO espera las 07:00)", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-18T00:30:00-03:00", // madrugada del día de inicio, antes de las 07:00
      timezone: TZ,
      // sin tripStartDateTime → fallback a 00:00 de travelDates.start
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("Caso E (borde): la víspera del día de inicio sigue bloqueado con el fallback", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-17T23:30:00-03:00",
      timezone: TZ,
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.LOCKED);
  });

  it("Caso F: el Capítulo II conserva el umbral editorial de las 07:00 (startDateTime no lo afecta)", () => {
    const pkg = tripPackage();
    const before7 = getStoryProgress(pkg, {
      now: "2026-07-19T06:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
      chapterStatuses: { "chapter-1": ChapterStatus.COMPLETED },
    });
    expect(before7["chapter-2"]).toBe(ChapterStatus.LOCKED);

    const after7 = getStoryProgress(pkg, {
      now: "2026-07-19T07:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
      chapterStatuses: { "chapter-1": ChapterStatus.COMPLETED },
    });
    expect(after7["chapter-2"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("Caso G: el Capítulo II sigue bloqueado si el anterior no está completo, aunque llegue su fecha", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-19T08:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
      // chapter-1 disponible pero NO completado
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
    expect(progress["chapter-2"]).toBe(ChapterStatus.LOCKED);
  });

  it("Caso H: la comparación es por instante real; usa el startDateTime del destino, no la fecha local del dispositivo (origen en -04:00)", () => {
    // startDateTime 09:00 en Buenos Aires (UTC-3) = 12:00Z. El dispositivo en
    // Santiago (UTC-4) marca 08:00 en ese mismo instante.
    const locked = getStoryProgress(tripPackage(), {
      now: "2026-07-18T07:59:00-04:00", // 11:59Z, aún no es 09:00 en destino
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
    });
    expect(locked["chapter-1"]).toBe(ChapterStatus.LOCKED);

    const available = getStoryProgress(tripPackage(), {
      now: "2026-07-18T08:00:00-04:00", // 12:00Z, ya son las 09:00 en destino
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
    });
    expect(available["chapter-1"]).toBe(ChapterStatus.AVAILABLE);
  });

  it("un Capítulo I ya iniciado nunca vuelve a bloquearse aunque el startDateTime parezca futuro", () => {
    const progress = getStoryProgress(tripPackage(), {
      now: "2026-07-18T06:00:00-03:00",
      timezone: TZ,
      tripStartDateTime: "2026-07-18T09:00",
      chapterStatuses: { "chapter-1": ChapterStatus.STARTED },
    });
    expect(progress["chapter-1"]).toBe(ChapterStatus.STARTED);
  });
});
