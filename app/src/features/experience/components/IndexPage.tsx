import { useExperienceCtx } from "./experienceContext";
import { IntroParticles } from "./IntroParticles";
import { ChapterList } from "./ChapterList";
import { PreparationIndexEntry } from "./Preparations";
import { ChapterStatus, StoryMode } from "@/features/story/engine/types";
import {
  calendarDateFrom,
  getChapterReferenceCalendarDate,
  getChapterReferenceDate,
  resolveStoryTimezone,
} from "@/features/story/engine/storyProgress";
import { formatChapterDate } from "../lib/format";

interface IndexPageProps {
  pendingReveal?: boolean;
  revealing?: boolean;
  extraClass?: string;
  showParticles?: boolean;
  returnMode?: boolean;
}

// Espejo de renderIndexPage: el índice de capítulos como página propia del libro.
export function IndexPage({
  pendingReveal = false,
  revealing = false,
  extraClass = "",
  showParticles = false,
  returnMode = false,
}: IndexPageProps) {
  const { view, storyPackage, interactive, preparationCompletedIds, actions } =
    useExperienceCtx();
  const classes = [
    "book-page",
    "page-index",
    extraClass,
    pendingReveal ? "page-index-pending" : "",
    revealing ? "is-revealing" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const completedIds = new Set(preparationCompletedIds);
  return (
    <section className={classes}>
      {showParticles ? <IntroParticles extraClass="index-particles" /> : null}
      <p className="eyebrow">Tu viaje</p>
      {view.currentMode === StoryMode.PRE_TRIP ? (
        <PreparationIndexEntry storyPackage={storyPackage} completedIds={completedIds} />
      ) : null}
      <h2 className="page-index-title">Capítulos</h2>
      <ChapterList />
      <BookEndEntries />
      {returnMode && interactive ? (
        <p className="index-current-return">
          <button
            type="button"
            className="book-back-link"
            onClick={() => actions.resumeReading()}
          >
            {view.visibleChapter ? "← Volver al capítulo" : "← Volver"}
          </button>
        </p>
      ) : null}
    </section>
  );
}

// Cierre del libro: el epílogo y la carta final quedan a mano cuando el viaje
// terminó (modo libro) o ya se vive como recuerdo — sin ceremonias obligatorias.
export function BookEndEntries() {
  const { view, storyPackage, interactive, actions, now, tripTimezone } = useExperienceCtx();
  if (!interactive || !(view.bookMode || view.memoryModeAvailable)) return null;
  const special = storyPackage.specialChapter ?? null;
  const specialStatus = view.specialChapterStatus;
  const specialOpen = Boolean(special && specialStatus && specialStatus !== ChapterStatus.LOCKED);
  const letter = storyPackage.baseCopy.finalLetter;
  const specialDate = special ? getChapterReferenceDate(special, storyPackage) : null;
  // Evita citar una fecha pasada como promesa.
  const specialDatePassed = special
    ? getChapterReferenceCalendarDate(special, storyPackage) <
      calendarDateFrom(now, resolveStoryTimezone(storyPackage, tripTimezone))
    : false;
  if (!special && !letter) return null;
  return (
    <ol className="chapter-index chapter-index-book-end" aria-label="Final del libro">
      {special ? (
        <li className={`chapter-index-item chapter-index-item-${specialStatus ?? ChapterStatus.LOCKED}`}>
          {specialOpen ? (
            <button
              type="button"
              className="chapter-index-open"
              data-chapter-id={special.id}
              aria-label={`Abrir ${special.title}`}
              onClick={() => (actions.openChapter ? actions.openChapter(special.id) : actions.resumeReading())}
            >
              <BookEndContent
                marker={specialStatus === ChapterStatus.COMPLETED ? "✓" : "•"}
                title={special.title}
                status={specialStatus === ChapterStatus.COMPLETED ? "Vivido" : "Abierto"}
              />
            </button>
          ) : (
            <BookEndContent
              marker="—"
              title={special.title}
              status={specialDate && !specialDatePassed ? `Se abre el ${formatChapterDate(specialDate)}` : "Nos espera"}
            />
          )}
        </li>
      ) : null}
      {letter ? (
        <li className="chapter-index-item chapter-index-item-letter">
          <button
            type="button"
            className="chapter-index-open"
            aria-label="Leer la carta final"
            onClick={() => (actions.closeChapter ? actions.closeChapter() : actions.resumeReading())}
          >
            <BookEndContent marker="✉" title="La carta final" status="Para leer cuando quieran" />
          </button>
        </li>
      ) : null}
    </ol>
  );
}

function BookEndContent({ marker, title, status }: { marker: string; title: string; status: string }) {
  return (
    <>
      <span className="chapter-index-marker" aria-hidden="true">{marker}</span>
      <span className="chapter-index-number" aria-hidden="true">·</span>
      <span className="chapter-index-text">
        <span className="chapter-index-title">{title}</span>
        <span className="chapter-index-status">{status}</span>
      </span>
    </>
  );
}

// Espejo de renderJourneyIndex: el índice cuando se abre "Capítulos" desde la lectura.
export function JourneyIndex() {
  const { view } = useExperienceCtx();
  return (
    <div className="book book-index-return">
      <IndexPage
        extraClass="page-index-return"
        returnMode={view.currentMode !== StoryMode.PRE_TRIP}
      />
    </div>
  );
}
