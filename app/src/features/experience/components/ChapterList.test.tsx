import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ExperienceContext } from "./experienceContext";
import { ChapterList } from "./ChapterList";
import { BookEndEntries } from "./IndexPage";
import { demoStoryPackage } from "../data/demoStory";
import { getStoryView } from "@/features/story/engine/storyEngine";
import type { ExperienceActions, ExperienceContextValue } from "../experienceTypes";
import type { ChapterStatuses } from "@/features/story/engine/types";

const chapters = [...demoStoryPackage.chapters].sort((a, b) => a.order - b.order);

function renderIndex(now: Date, chapterStatuses: ChapterStatuses = {}, tripTimezone?: string) {
  const actions = {
    openChapter: vi.fn(),
    closeChapter: vi.fn(),
    resumeReading: vi.fn(),
    openLockedChapter: vi.fn(),
  } as unknown as ExperienceActions;
  const view = getStoryView(demoStoryPackage, { now, chapterStatuses, timezone: tripTimezone });
  const value = {
    storyPackage: demoStoryPackage,
    view,
    now,
    interactive: true,
    tripTimezone,
    actions,
  } as unknown as ExperienceContextValue;
  render(
    <ExperienceContext.Provider value={value}>
      <ChapterList />
      <BookEndEntries />
    </ExperienceContext.Provider>,
  );
  return actions;
}

describe("ChapterList — releer y modo libro", () => {
  it("un día vivido se puede releer desde el índice", () => {
    const actions = renderIndex(new Date("2026-07-19T12:00:00-03:00"), {
      [chapters[0].id]: "completed",
    });
    fireEvent.click(screen.getByRole("button", { name: "Releer el capítulo I" }));
    expect(actions.openChapter).toHaveBeenCalledWith(chapters[0].id);
    // El capítulo de hoy vuelve a la lectura con su scroll.
    fireEvent.click(screen.getByRole("button", { name: "Volver al capítulo II" }));
    expect(actions.resumeReading).toHaveBeenCalled();
  });

  it("tras el viaje todos los capítulos se abren y el epílogo y la carta quedan a mano", () => {
    const actions = renderIndex(new Date("2026-09-01T12:00:00-03:00"));
    for (const [index] of chapters.entries()) {
      expect(screen.getByRole("button", { name: new RegExp(`capítulo ${["I", "II", "III", "IV", "V"][index]}$`) })).toBeInTheDocument();
    }
    expect(screen.queryByText("Hoy")).toBeNull();
    expect(screen.getAllByText("Abierto").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: `Abrir ${demoStoryPackage.specialChapter!.title}` }));
    expect(actions.openChapter).toHaveBeenCalledWith(demoStoryPackage.specialChapter!.id);
    fireEvent.click(screen.getByRole("button", { name: "Leer la carta final" }));
    expect(actions.closeChapter).toHaveBeenCalled();
  });

  it("decide 'Hoy' en la zona del viaje conectado, no solo en la del package", () => {
    // 2026-07-19T02:00Z: en Buenos Aires (package) todavía es 18 de julio, pero el
    // viaje conectado está en Tokio, donde ya es 19: el día I ya no es "Hoy".
    renderIndex(new Date("2026-07-19T02:00:00Z"), {}, "Asia/Tokyo");
    expect(screen.queryByText("Hoy")).toBeNull();
    expect(screen.getByText("Nos espera")).toBeInTheDocument();
  });
});
