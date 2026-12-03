import { useExperienceCtx } from "./experienceContext";
import { buildChapterSummary } from "../lib/chapterSummary";
import type { ChapterSummaryEntry } from "../lib/chapterSummary";
import {
  BOOK_OPEN_LABEL,
  CHAPTER_INDEX_MARKER,
  formatChapterDate,
  openChapterLabel,
  teaserForChapter,
  toRoman,
} from "../lib/format";
import { ChapterStatus } from "@/features/story/engine/types";
import {
  calendarDateFrom,
  getChapterReferenceCalendarDate,
  resolveStoryTimezone,
} from "@/features/story/engine/storyProgress";

// El fragmento interno común a las tres variantes (locked / current / estático).
function ChapterIndexContent({
  entry,
  label,
  statusLine,
}: {
  entry: ChapterSummaryEntry;
  label: string;
  statusLine: string | undefined;
}) {
  return (
    <>
      <span className="chapter-index-marker" aria-hidden="true">
        {CHAPTER_INDEX_MARKER[entry.status]}
      </span>
      <span className="chapter-index-number">{toRoman(entry.order)}</span>
      <span className="chapter-index-text">
        <span className="chapter-index-title">{label}</span>
        <span className="chapter-index-status">{statusLine}</span>
      </span>
    </>
  );
}

// Espejo de renderChapterList. Tabla de contenidos de un libro — un capítulo
// futuro solo muestra su fecha (nunca su título), nunca un spoiler.
export function ChapterList({ extraClass = "" }: { extraClass?: string }) {
  const { view, storyPackage, interactive, actions, now, tripTimezone } = useExperienceCtx();
  const entries = buildChapterSummary(view, storyPackage);
  // "Hoy" se decide en la zona del viaje conectado (si existe), no solo en la del package.
  const today = calendarDateFrom(now, resolveStoryTimezone(storyPackage, tripTimezone));
  const referenceDayOf = (id: string) => {
    const chapter = storyPackage.chapters.find((c) => c.id === id);
    return chapter ? getChapterReferenceCalendarDate(chapter, storyPackage) : null;
  };
  return (
    <ol className={`chapter-index ${extraClass}`}>
      {entries.map((entry) => {
        const { id, order, status } = entry;
        const isLocked = status === ChapterStatus.LOCKED;
        const isCurrent =
          status === ChapterStatus.AVAILABLE || status === ChapterStatus.STARTED;
        const label = isLocked ? formatChapterDate(entry.referenceDate) : entry.title;
        const referenceDay = referenceDayOf(id);
        // Fechas de calendario YYYY-MM-DD: comparar strings es comparar fechas.
        const dateReached = referenceDay !== null && referenceDay <= today;
        // En modo libro un día que nadie cerró no es deuda: queda "Abierto".
        const statusLine = isLocked
          ? teaserForChapter(order)
          : view.bookMode && status !== ChapterStatus.COMPLETED
            ? BOOK_OPEN_LABEL
            : openChapterLabel(status, referenceDay === today);
        const className = [
          "chapter-index-item",
          `chapter-index-item-${status}`,
          isCurrent ? "chapter-index-item-current" : "",
        ]
          .filter(Boolean)
          .join(" ");
        const content = (
          <ChapterIndexContent entry={entry} label={label} statusLine={statusLine} />
        );
        // La página abierta vuelve con su scroll; cualquier otro capítulo no
        // bloqueado (un día vivido, o uno ya pasado) se abre para leerlo.
        const isOpenPage = view.visibleChapter?.id === id;
        const markCurrent = isOpenPage || (isCurrent && !view.visibleChapter && !view.bookMode);
        const openThis = () => {
          if (isOpenPage || !actions.openChapter) {
            actions.resumeReading();
          } else {
            actions.openChapter(id);
          }
        };
        const openLabel = isOpenPage
          ? `Volver al capítulo ${toRoman(order)}`
          : status === ChapterStatus.COMPLETED
            ? `Releer el capítulo ${toRoman(order)}`
            : `Abrir el capítulo ${toRoman(order)}`;
        return (
          <li
            key={id}
            className={className}
            {...(markCurrent ? { "aria-current": "step" as const } : {})}
          >
            {isLocked && interactive ? (
              <button
                type="button"
                className="chapter-index-lock"
                data-chapter-id={id}
                data-unlock-label={label}
                aria-label={
                  dateReached
                    ? `Capítulo ${toRoman(order)} se abrirá al cerrar el anterior`
                    : `Capítulo ${toRoman(order)} estará disponible el ${label}`
                }
                onClick={() => actions.openLockedChapter(id, label, dateReached)}
              >
                {content}
              </button>
            ) : !isLocked && interactive ? (
              <button
                type="button"
                className="chapter-index-open"
                data-chapter-id={id}
                aria-label={openLabel}
                onClick={openThis}
              >
                {content}
              </button>
            ) : (
              content
            )}
          </li>
        );
      })}
    </ol>
  );
}
