import { describeDuration, firstDayHint, lastDayHint } from "../../lib/duration";
import { formatHumanDate, formatHumanDateTime } from "../../lib/dateFormat";
import { buildStorySentence } from "../../lib/storySentence";
import { formatPlaceLabel } from "../../lib/placeLabel";
import {
  companionLabel,
  reasonLabel,
  styleLabels,
  budgetStyleLabel,
  specialOccasionLabel,
  travelPaceLabel,
} from "../../data/travelOptions";
import { WizardShell } from "@/components/wizard/WizardShell";
import { buildSpecialOccasion, cleanTravelerNames, type WizardData, type WizardStep } from "./wizardData";

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

interface Props {
  data: WizardData;
  onEditStep: (step: WizardStep) => void;
  onBack: () => void;
  onBegin: () => void;
  submitError?: string | null;
}

const ACCOMMODATION_LABELS: Record<string, string> = {
  hotel: "Hotel",
  address: "Dirección",
  neighborhood: "Barrio",
};

function travelersText(count: number | null): string {
  if (count == null) return "—";
  return `${count} ${count === 1 ? "persona" : "personas"}`;
}

// "Creo que ya empiezo a conocer esta historia" — no es una confirmación ni
// un listado de campos, es una portada: el mismo lenguaje editorial que
// Experience (mucho aire, sin cajas ni etiquetas en mayúscula). Cada dato
// sigue siendo editable con un click — solo que ahora se lee como prosa, no
// como filas de formulario. `aria-label` conserva el contexto ("Editar
// destino...") para lectores de pantalla, aunque visualmente no haya label.
export function SummaryStep({ data, onEditStep, onBack, onBegin, submitError }: Props) {
  const duration =
    data.startDateTime && data.endDateTime ? describeDuration(data.startDateTime, data.endDateTime) : null;
  const firstHint = data.startDateTime ? firstDayHint(data.startDateTime) : null;
  const lastHint = data.endDateTime ? lastDayHint(data.endDateTime) : null;
  const hasAccommodation = Boolean(data.accommodation && data.accommodation.type !== "unknown");
  const sentence = buildStorySentence({
    travelReason: data.travelReason,
    travelCompanions: data.travelCompanions,
    travelStyle: data.travelStyle,
    travelBudgetStyle: data.travelBudgetStyle,
  });

  const placeText = formatPlaceLabel(data.city?.name, data.city?.adminName, data.country?.name);
  const datesText =
    data.startDateTime && data.endDateTime
      ? `${formatHumanDateTime(data.startDateTime)} → ${formatHumanDateTime(data.endDateTime)}${
          duration ? ` · ${duration}` : ""
        }`
      : "—";
  const travelers = travelersText(data.expectedTravelers);
  const companions = companionLabel(data.travelCompanions ?? undefined) ?? "—";
  const reason = reasonLabel(data.travelReason ?? undefined) ?? "—";
  const style = styleLabels(data.travelStyle).join(" · ") || "—";
  const budgetStyle = budgetStyleLabel(data.travelBudgetStyle ?? undefined) ?? "—";
  const isSolo = data.travelCompanions === "solo";
  const travelerNames = cleanTravelerNames(data);
  const namesText = travelerNames.length > 0 ? joinNames(travelerNames) : null;
  const occasion = buildSpecialOccasion(data.specialOccasion);
  const occasionText = occasion
    ? [
        specialOccasionLabel(occasion.kind),
        occasion.date ? `el ${formatHumanDate(`${occasion.date}T12:00`)}` : null,
      ]
        .filter(Boolean)
        .join(", ")
    : null;
  const paceText = data.travelPace ? travelPaceLabel(data.travelPace) : null;
  const closingLine = isSolo
    ? "Vamos a preparar tu historia con cuidado. Te avisaremos por correo cuando esté lista."
    : "Vamos a preparar su historia con cuidado. Les avisaremos por correo cuando esté lista.";
  const accommodationNote = hasAccommodation
    ? `Empiezan cada día en ${data.accommodation?.name ?? ACCOMMODATION_LABELS[data.accommodation?.type ?? "unknown"]}`
    : "Todavía no eligieron dónde empezará cada día";

  return (
    <WizardShell
      question="Creo que ya empiezo a conocer esta historia."
      onBack={onBack}
      onNext={onBegin}
      nextLabel="Crear este viaje →"
    >
      <div className="story-cover">
        <button
          type="button"
          className="story-cover-place"
          aria-label={`Editar destino, actualmente ${placeText}`}
          onClick={() => onEditStep("city")}
        >
          {placeText}
        </button>
        <button
          type="button"
          className="story-cover-dates"
          aria-label={`Editar fechas, actualmente ${datesText}`}
          onClick={() => onEditStep("arrival")}
        >
          {datesText}
        </button>
        {(firstHint || lastHint) && (
          <p className="story-cover-hint">
            {firstHint && <span>{firstHint}</span>}
            {lastHint && <span>{lastHint}</span>}
          </p>
        )}

        <p className="story-cover-tags">
          <button
            type="button"
            aria-label={`Editar cantidad de personas, actualmente ${travelers}`}
            onClick={() => onEditStep("travelers")}
          >
            {travelers}
          </button>
          <span aria-hidden="true"> · </span>
          <button type="button" aria-label={`Editar compañía, actualmente ${companions}`} onClick={() => onEditStep("companions")}>
            {companions}
          </button>
          <span aria-hidden="true"> · </span>
          <button type="button" aria-label={`Editar motivo, actualmente ${reason}`} onClick={() => onEditStep("reason")}>
            {reason}
          </button>
          <span aria-hidden="true"> · </span>
          <button type="button" aria-label={`Editar estilo, actualmente ${style}`} onClick={() => onEditStep("style")}>
            {style}
          </button>
          <span aria-hidden="true"> · </span>
          <button
            type="button"
            aria-label={`Editar forma de vivir el viaje, actualmente ${budgetStyle}`}
            onClick={() => onEditStep("budgetStyle")}
          >
            {budgetStyle}
          </button>
          {paceText && (
            <>
              <span aria-hidden="true"> · </span>
              <button type="button" aria-label={`Editar ritmo, actualmente ${paceText}`} onClick={() => onEditStep("pace")}>
                {paceText}
              </button>
            </>
          )}
        </p>

        {namesText && (
          <button
            type="button"
            className="story-cover-note"
            aria-label={`Editar nombres, actualmente ${namesText}`}
            onClick={() => onEditStep("names")}
          >
            {namesText}
          </button>
        )}

        {occasionText && (
          <button
            type="button"
            className="story-cover-note"
            aria-label={`Editar fecha especial, actualmente ${occasionText}`}
            onClick={() => onEditStep("occasion")}
          >
            {occasionText}
            {occasion?.note ? ` · “${occasion.note}”` : ""}
          </button>
        )}

        <button
          type="button"
          className="story-cover-note"
          aria-label={`Editar alojamiento, actualmente ${accommodationNote}`}
          onClick={() => onEditStep("accommodation")}
        >
          {accommodationNote}
        </button>

        {data.travelContext && (
          <button
            type="button"
            className="story-cover-context"
            aria-label={`Editar contexto, actualmente ${data.travelContext}`}
            onClick={() => onEditStep("context")}
          >
            “{data.travelContext}”
          </button>
        )}

        <p className="story-cover-sentence">{sentence}</p>
        <p className="story-cover-hint">{closingLine}</p>
      </div>

      {submitError && <p className="trips-error">{submitError}</p>}
    </WizardShell>
  );
}
