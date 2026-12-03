import { describe, expect, it } from "vitest";
import { ChapterStatus } from "@/features/story/engine/types";
import { openChapterLabel, PAST_OPEN_LABEL } from "./format";
import { chooseLockedChapterNotice } from "./lockedChapter";

describe("openChapterLabel", () => {
  it("dice Hoy solo cuando la fecha del capítulo es hoy", () => {
    expect(openChapterLabel(ChapterStatus.AVAILABLE, true)).toBe("Hoy");
    expect(openChapterLabel(ChapterStatus.STARTED, true)).toBe("Hoy");
  });

  it("no dice Hoy para un capítulo abierto cuya fecha ya pasó", () => {
    expect(openChapterLabel(ChapterStatus.AVAILABLE, false)).toBe(PAST_OPEN_LABEL);
    expect(openChapterLabel(ChapterStatus.STARTED, false)).toBe(PAST_OPEN_LABEL);
  });

  it("conserva Vivido para capítulos completados", () => {
    expect(openChapterLabel(ChapterStatus.COMPLETED, false)).toBe("Vivido");
  });
});

describe("chooseLockedChapterNotice", () => {
  it("nunca cita una fecha cuando solo falta cerrar el capítulo anterior", () => {
    for (let i = 0; i < 50; i += 1) {
      const notice = chooseLockedChapterNotice("19 de julio", true);
      expect(`${notice.line} ${notice.detail}`).not.toContain("19 de julio");
    }
  });

  it("sigue usando la fecha cuando el capítulo aún no llega", () => {
    const details = Array.from({ length: 80 }, () => chooseLockedChapterNotice("19 de julio").detail);
    expect(details.some((d) => d.includes("19 de julio"))).toBe(true);
  });
});
