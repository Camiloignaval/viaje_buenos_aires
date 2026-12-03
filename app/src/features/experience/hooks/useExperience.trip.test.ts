// Durante y después del viaje: sync por viaje conectado, reloj vivo, guardado
// que informa fallos, lectura de capítulos vividos y modo libro.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { demoStoryPackage } from "../data/demoStory";
import { StoryMode } from "@/features/story/engine/types";
import { memoriesKey } from "@/features/album/data/memoryStore";

const { syncNow, syncTrip } = vi.hoisted(() => ({
  syncNow: vi.fn(async () => null),
  syncTrip: vi.fn(async () => null),
}));

vi.mock("@/features/album/data/photoStore", () => ({
  savePhotoBlob: vi.fn(async () => "photo-local-1"),
  deletePhotoBlob: vi.fn(async () => undefined),
  loadPhotoBlob: vi.fn(async () => null),
}));
vi.mock("@/features/sync/syncClient", () => ({
  syncNow,
  syncTrip,
  saveSyncToken: vi.fn(),
  getSyncToken: () => null,
  extractTokenFromUrl: () => null,
  isRemotePhotoUrl: (value: unknown) => typeof value === "string" && value.startsWith("https://"),
}));
vi.mock("@/lib/prefersReducedMotion", () => ({ prefersReducedMotion: () => true }));

import { useExperience } from "./useExperience";

const TRIP = "665f1c2b9d3e4a0012345678";
const chapters = [...demoStoryPackage.chapters].sort((a, b) => a.order - b.order);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

function setNow(iso: string, extra: ("setInterval" | "clearInterval")[] = []) {
  vi.useFakeTimers({ toFake: ["Date", ...extra] });
  vi.setSystemTime(new Date(iso));
}

describe("useExperience — viaje conectado", () => {
  it("sincroniza por el viaje (sesión), no por el token legacy, y muestra estado de fotos", () => {
    setNow("2026-07-19T12:00:00-03:00");
    const { result } = renderHook(
      () => useExperience(demoStoryPackage, TRIP, undefined, undefined, { tripSync: true }),
      { wrapper: MemoryRouter },
    );
    expect(syncTrip).toHaveBeenCalledWith(TRIP, expect.any(Function), { respectBackoff: true });
    expect(syncNow).not.toHaveBeenCalled();
    expect(result.current.value.syncEnabled).toBe(true);
  });

  it("sin tripSync conserva el flujo legacy intacto", () => {
    setNow("2026-07-19T12:00:00-03:00");
    renderHook(() => useExperience(demoStoryPackage, TRIP), { wrapper: MemoryRouter });
    expect(syncNow).toHaveBeenCalledWith(TRIP, expect.any(Function), { respectBackoff: true });
    expect(syncTrip).not.toHaveBeenCalled();
  });
});

describe("useExperience — reloj vivo", () => {
  it("abre el día siguiente sin recargar al pasar la medianoche", () => {
    setNow("2026-07-17T23:59:30-03:00", ["setInterval", "clearInterval"]);
    const { result } = renderHook(() => useExperience(demoStoryPackage, TRIP), {
      wrapper: MemoryRouter,
    });
    expect(result.current.value.view.currentMode).toBe(StoryMode.PRE_TRIP);

    act(() => {
      vi.setSystemTime(new Date("2026-07-18T00:00:30-03:00"));
      vi.advanceTimersByTime(60_000);
    });
    expect(result.current.value.view.currentMode).toBe(StoryMode.IN_PROGRESS);
  });

  it("también refresca al volver a la app (visibilitychange)", () => {
    setNow("2026-07-17T23:59:30-03:00");
    const { result } = renderHook(() => useExperience(demoStoryPackage, TRIP), {
      wrapper: MemoryRouter,
    });
    act(() => {
      vi.setSystemTime(new Date("2026-07-18T09:00:00-03:00"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(result.current.value.view.currentMode).toBe(StoryMode.IN_PROGRESS);
  });
});

describe("useExperience — guardar un recuerdo", () => {
  it("si el teléfono rechaza la escritura, informa el fallo y conserva el borrador", async () => {
    setNow("2026-07-18T12:00:00-03:00");
    const { result } = renderHook(() => useExperience(demoStoryPackage, TRIP), {
      wrapper: MemoryRouter,
    });
    const chapterId = chapters[0].id;
    act(() => {
      const files = [new File(["x"], "a.jpg", { type: "image/jpeg" })] as unknown as FileList;
      result.current.value.actions.addStagedPhotos(chapterId, null, files);
    });

    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation((key: string) => {
      if (key === memoriesKey(TRIP)) throw new Error("QuotaExceededError");
    });
    let saved: boolean | void = undefined;
    await act(async () => {
      saved = await result.current.value.actions.createMemory(chapterId, null, "Una nota");
    });
    setItem.mockRestore();

    expect(saved).toBe(false);
    expect(result.current.value.stagedPhotosBySlot.get(`${chapterId}::`)).toHaveLength(1);

    await act(async () => {
      saved = await result.current.value.actions.createMemory(chapterId, null, "Una nota");
    });
    expect(saved).toBe(true);
    expect([...result.current.value.stagedPhotosBySlot.values()].flat()).toHaveLength(0);
  });
});

describe("useExperience — borrar de verdad (Art. 11)", () => {
  it("eliminar deja una lápida, borra el Blob local y sincroniza sin esperar el backoff", async () => {
    setNow("2026-07-18T12:00:00-03:00");
    const chapterId = chapters[0].id;
    const { result } = renderHook(
      () => useExperience(demoStoryPackage, TRIP, undefined, undefined, { tripSync: true }),
      { wrapper: MemoryRouter },
    );
    act(() => {
      const files = [new File(["x"], "a.jpg", { type: "image/jpeg" })] as unknown as FileList;
      result.current.value.actions.addStagedPhotos(chapterId, null, files);
    });
    await act(async () => {
      await result.current.value.actions.createMemory(chapterId, null, "Borrable");
    });
    const [memory] = JSON.parse(window.localStorage.getItem(memoriesKey(TRIP)) ?? "[]") as { id: string }[];
    syncTrip.mockClear();

    await act(async () => {
      result.current.value.actions.deleteMemory(memory.id);
    });

    const [stored] = JSON.parse(window.localStorage.getItem(memoriesKey(TRIP)) ?? "[]");
    expect(stored).toMatchObject({ id: memory.id, note: "", photos: [], dirty: true });
    expect(stored.deletedAt).toEqual(expect.any(String));
    expect(result.current.value.memories).toEqual([]);
    const { deletePhotoBlob } = await import("@/features/album/data/photoStore");
    expect(deletePhotoBlob).toHaveBeenCalledWith("photo-local-1");
    expect(syncTrip).toHaveBeenCalledWith(TRIP, expect.any(Function), { respectBackoff: false });
  });

  it("al volver la red se limpian las esperas de reintento", () => {
    setNow("2026-07-18T12:00:00-03:00");
    window.localStorage.setItem(`alaia:sync-backoff:${TRIP}`, JSON.stringify({ sync: { failures: 3, nextRetryAt: Date.now() + 60_000 } }));
    renderHook(
      () => useExperience(demoStoryPackage, TRIP, undefined, undefined, { tripSync: true }),
      { wrapper: MemoryRouter },
    );
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    expect(window.localStorage.getItem(`alaia:sync-backoff:${TRIP}`)).toBeNull();
  });
});

describe("useExperience — releer y modo libro", () => {
  it("tras el viaje entra en modo libro y abre cualquier capítulo sin cierres", () => {
    setNow("2026-08-15T12:00:00-03:00");
    const { result } = renderHook(() => useExperience(demoStoryPackage, TRIP), {
      wrapper: MemoryRouter,
    });
    expect(result.current.value.view.currentMode).toBe(StoryMode.MEMORY_MODE);
    expect(result.current.value.view.bookMode).toBe(true);

    act(() => result.current.value.actions.openChapter?.(chapters[2].id));
    expect(result.current.value.view.currentMode).toBe(StoryMode.IN_PROGRESS);
    expect(result.current.value.view.visibleChapter?.id).toBe(chapters[2].id);

    const epilogueId = demoStoryPackage.specialChapter!.id;
    act(() => result.current.value.actions.openChapter?.(epilogueId));
    expect(result.current.value.view.currentMode).toBe(StoryMode.EPILOGUE);

    act(() => result.current.value.actions.closeChapter?.());
    expect(result.current.value.view.currentMode).toBe(StoryMode.MEMORY_MODE);
  });

  it("durante el viaje permite releer un día ya vivido", () => {
    setNow("2026-07-19T12:00:00-03:00");
    window.localStorage.setItem(
      `alaia:progress:${TRIP}`,
      JSON.stringify({ [chapters[0].id]: "completed" }),
    );
    const { result } = renderHook(() => useExperience(demoStoryPackage, TRIP), {
      wrapper: MemoryRouter,
    });
    expect(result.current.value.view.visibleChapter?.id).toBe(chapters[1].id);

    act(() => result.current.value.actions.openChapter?.(chapters[0].id));
    expect(result.current.value.view.visibleChapter?.id).toBe(chapters[0].id);
    expect(result.current.value.view.visibleChapter?.status).toBe("completed");

    // Un capítulo bloqueado nunca se abre por esta vía.
    act(() => result.current.value.actions.openChapter?.(chapters[3].id));
    expect(result.current.value.view.visibleChapter?.id).toBe(chapters[1].id);
  });
});
