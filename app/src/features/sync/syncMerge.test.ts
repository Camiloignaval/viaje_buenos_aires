import { describe, it, expect } from "vitest";
import { isTombstone, mergeChapterStatuses, reconcileWithServer } from "./syncMerge";
import type { Memory } from "@/features/album/data/types";

/** Los fixtures usan Memorias mínimas (la reconciliación mira id/contenido/lápidas). */
function mem(partial: Partial<Memory>): Memory {
  return partial as Memory;
}

describe("mergeChapterStatuses", () => {
  it("un capítulo solo de un lado se conserva tal cual", () => {
    expect(mergeChapterStatuses({ "chapter-1": "available" }, {})).toEqual({
      "chapter-1": "available",
    });
  });

  it("ante conflicto, gana el estado más avanzado (nunca retrocede)", () => {
    expect(
      mergeChapterStatuses({ "chapter-1": "completed" }, { "chapter-1": "started" }),
    ).toEqual({ "chapter-1": "completed" });
    expect(
      mergeChapterStatuses({ "chapter-1": "available" }, { "chapter-1": "completed" }),
    ).toEqual({ "chapter-1": "completed" });
  });

  it("capítulos de ambos lados se combinan todos", () => {
    expect(
      mergeChapterStatuses({ "chapter-1": "completed" }, { "chapter-2": "available" }),
    ).toEqual({ "chapter-1": "completed", "chapter-2": "available" });
  });
});

describe("reconcileWithServer (sin relojes)", () => {
  const S = "2026-07-19T12:00:00.000Z";

  it("lo que no cambió desde el envío toma la versión del servidor, aunque el reloj local sea posterior", () => {
    const local = mem({ id: "m", note: "local", updatedAt: "2031-01-01T00:00:00Z", dirty: false, serverUpdatedAt: "2026-07-19T10:00:00.000Z" });
    const server = mem({ id: "m", note: "servidor", updatedAt: "2026-07-19T11:00:00Z", dirty: false, serverUpdatedAt: S });
    expect(reconcileWithServer([server], [local], [local])).toEqual([server]);
  });

  it("lo editado mientras viajaba la red se conserva (dirty), aunque su updatedAt sea más viejo", () => {
    const sent = mem({ id: "m", note: "v1", updatedAt: "2026-07-19T11:00:00Z", dirty: true });
    const editedDuringFlight = mem({ id: "m", note: "v2", updatedAt: "2020-01-01T00:00:00Z", dirty: true });
    const server = mem({ id: "m", note: "v1", dirty: false, serverUpdatedAt: S });
    expect(reconcileWithServer([server], [sent], [editedDuringFlight])).toEqual([editedDuringFlight]);
  });

  it("una lápida del servidor gana sobre una edición local en vuelo", () => {
    const sent = mem({ id: "m", note: "v1", dirty: false, serverUpdatedAt: "2026-07-19T10:00:00.000Z" });
    const edited = mem({ id: "m", note: "v2", dirty: true, serverUpdatedAt: "2026-07-19T10:00:00.000Z" });
    const tombstone = mem({ id: "m", note: "", photos: [], deletedAt: "2026-07-19T11:00:00Z", deletedBy: "u", serverUpdatedAt: S, dirty: false });
    const result = reconcileWithServer([tombstone], [sent], [edited]);
    expect(result).toEqual([tombstone]);
    expect(isTombstone(result[0])).toBe(true);
  });

  it("un borrado local en vuelo no se pierde aunque el servidor devuelva la versión viva", () => {
    const sent = mem({ id: "m", note: "v1", dirty: false, serverUpdatedAt: S });
    const deletedLocally = mem({ id: "m", note: "", photos: [], deletedAt: "2026-07-19T12:00:01Z", dirty: true, serverUpdatedAt: S });
    const server = mem({ id: "m", note: "v1", dirty: false, serverUpdatedAt: S });
    expect(reconcileWithServer([server], [sent], [deletedLocally])).toEqual([deletedLocally]);
  });

  it("lápidas de foto del servidor se aplican a una edición local en vuelo", () => {
    const photo = "https://res.cloudinary.com/x/a.jpg";
    const sent = mem({ id: "m", note: "v1", photos: [photo], dirty: false, serverUpdatedAt: S });
    const edited = mem({ id: "m", note: "v2", photos: [photo], dirty: true, serverUpdatedAt: S });
    const server = mem({ id: "m", note: "v1", photos: [], photoTombstones: [{ photo, deletedAt: S, deletedBy: "u" }], serverUpdatedAt: S, dirty: false });
    const [result] = reconcileWithServer([server], [sent], [edited]);
    expect(result.note).toBe("v2");
    expect(result.photos).toEqual([]);
    expect(result.photoTombstones).toHaveLength(1);
  });

  it("lo que el servidor ya conocía y no devuelve (lápida purgada) se suelta; lo nunca sincronizado no", () => {
    const purged = mem({ id: "viejo", deletedAt: "2026-01-01T00:00:00Z", dirty: false, serverUpdatedAt: "2026-01-01T00:00:00.000Z" });
    const neverSynced = mem({ id: "nuevo", note: "n", dirty: true, serverUpdatedAt: null });
    const result = reconcileWithServer([], [purged, neverSynced], [purged, neverSynced]);
    expect(result.map((memory) => memory.id)).toEqual(["nuevo"]);
  });

  it("recuerdos nuevos de otro dispositivo se suman", () => {
    const local = mem({ id: "a", note: "mía", dirty: false, serverUpdatedAt: S });
    const other = mem({ id: "b", note: "suya", dirty: false, serverUpdatedAt: S });
    expect(reconcileWithServer([local, other], [local], [local]).map((memory) => memory.id)).toEqual(["a", "b"]);
  });
});
