import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoadingScreen } from "@/components/feedback/LoadingScreen";
import { WizardShell } from "@/components/wizard/WizardShell";
import { useConnectedTrip } from "@/features/connected/hooks/useConnectedTrip";
import { ExperienceUnavailable } from "@/features/experience/components/ExperienceUnavailable";
import { updateTrip, type UpdateTripInput } from "../../api/tripsApi";
import { specialOccasionLabel, travelPaceLabel } from "../../data/travelOptions";
import { tripsQueryKey } from "../../hooks/useTrips";
import { formatHumanDate, formatHumanDateTime } from "../../lib/dateFormat";
import { describeDuration } from "../../lib/duration";
import { formatDestination } from "../../lib/formatDestination";
import { tripHomeUrl } from "../../lib/tripUrl";
import type { Trip } from "../../types";
import { AccommodationStep } from "../wizard/AccommodationStep";
import { ArrivalStep } from "../wizard/ArrivalStep";
import { ContextStep } from "../wizard/ContextStep";
import { DepartureStep } from "../wizard/DepartureStep";
import { NamesStep } from "../wizard/NamesStep";
import { OccasionStep } from "../wizard/OccasionStep";
import { PaceStep } from "../wizard/PaceStep";
import { TitleStep } from "../wizard/TitleStep";
import { TravelersStep } from "../wizard/TravelersStep";
import {
  EMPTY_SPECIAL_OCCASION,
  buildSpecialOccasion,
  canAdvanceFrom,
  cleanTravelerNames,
  travelerNameSlots,
  INITIAL_WIZARD_DATA,
} from "../wizard/wizardData";
import "../wizard/createTripWizard.css";
import {
  buildTripPatch,
  datesChanged,
  editDataFromTrip,
  isEditStepApplicable,
  validateEdit,
  type EditStep,
  type EditTripData,
} from "./editTripData";

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

function hasPublishedStory(trip: Trip): boolean {
  const status = trip.storyStatus ?? (trip.baseStoryId ? "ready" : "requested");
  return status !== "requested";
}

// Editar un viaje ya creado (solo owners): un resumen editable que reutiliza
// los pasos del wizard, uno por pantalla. El destino no cambia: otro destino es
// otro viaje. Si cambian las fechas y ya hay historia, se avisa con calma que
// el equipo la ajustará; mientras tanto sigue legible.
export default function EditTripPage() {
  const { tripId } = useParams();
  const tripState = useConnectedTrip(tripId ?? null);

  if (tripState.status === "loading" || tripState.status === "local") return <LoadingScreen />;
  if (tripState.status === "error") return <ExperienceUnavailable variant="error" tripId={tripId} />;
  const trip = tripState.trip;
  if (!trip) return <ExperienceUnavailable variant="not-found" />;
  // Solo el owner edita; el resto vuelve a la Portada sin ruido.
  if (trip.role !== "owner") return <Navigate to={tripHomeUrl(trip.id)} replace />;

  return <EditTripFlow key={trip.id} trip={trip} />;
}

function EditTripFlow({ trip }: Readonly<{ trip: Trip }>) {
  const [data, setData] = useState<EditTripData>(() => editDataFromTrip(trip));
  const [view, setView] = useState<EditStep | "summary">("summary");
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const save = useMutation({
    mutationFn: (patch: UpdateTripInput) => updateTrip(trip.id, patch),
    onSuccess: ({ trip: updated }) => {
      queryClient.setQueryData(["connected", "trip", trip.id], { trip: updated });
      void queryClient.invalidateQueries({ queryKey: tripsQueryKey });
      navigate(tripHomeUrl(trip.id));
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : "No pudimos guardar los cambios. Intenten de nuevo en un momento.");
    },
  });

  const destination = typeof trip.destination === "object" ? trip.destination : null;
  const cityName = destination?.cityName ?? null;
  const timeZone = destination?.timezone;
  // Los pasos del wizard leen su forma de datos; se completa con lo editable.
  const wizardView = { ...INITIAL_WIZARD_DATA, ...data };

  function update(patch: Partial<EditTripData>) {
    setData((current) => ({ ...current, ...patch }));
  }
  function backToSummary() {
    setError(null);
    setView("summary");
  }
  function applyAndReturn(patch: Partial<EditTripData>) {
    update(patch);
    backToSummary();
  }

  const patch = buildTripPatch(data, trip);
  const hasChanges = Object.keys(patch).length > 0;
  const willAdjustStory = datesChanged(patch) && hasPublishedStory(trip);

  function handleSave() {
    const problem = validateEdit(data, trip);
    if (problem) {
      setError(problem);
      return;
    }
    if (!hasChanges) {
      navigate(tripHomeUrl(trip.id));
      return;
    }
    setError(null);
    save.mutate(patch);
  }

  switch (view) {
    case "title":
      return (
        <TitleStep
          value={data.title}
          onChange={(title) => update({ title })}
          onBack={backToSummary}
          onNext={backToSummary}
          canAdvance={canAdvanceFrom("title", wizardView)}
        />
      );
    case "arrival":
      return (
        <ArrivalStep
          value={data.startDateTime}
          cityName={cityName}
          timeZone={timeZone}
          onChange={(startDateTime) => update({ startDateTime })}
          onBack={backToSummary}
          onNext={() => setView("departure")}
          canAdvance={canAdvanceFrom("arrival", wizardView)}
        />
      );
    case "departure":
      return (
        <DepartureStep
          value={data.endDateTime}
          minDateTime={data.startDateTime}
          cityName={cityName}
          timeZone={timeZone}
          onChange={(endDateTime) => update({ endDateTime })}
          onBack={() => setView("arrival")}
          onNext={backToSummary}
          canAdvance={canAdvanceFrom("departure", wizardView)}
        />
      );
    case "travelers":
      return (
        <TravelersStep
          value={data.expectedTravelers}
          onChange={(expectedTravelers) => update({ expectedTravelers })}
          onBack={backToSummary}
          onNext={backToSummary}
          canAdvance={canAdvanceFrom("travelers", wizardView)}
        />
      );
    case "names":
      return (
        <NamesStep
          slots={travelerNameSlots(data)}
          value={data.travelerNames}
          onChange={(travelerNames) => update({ travelerNames })}
          onBack={backToSummary}
          onNext={backToSummary}
          onSkip={() => applyAndReturn({ travelerNames: [] })}
        />
      );
    case "occasion":
      return (
        <OccasionStep
          value={data.specialOccasion}
          startDateTime={data.startDateTime}
          endDateTime={data.endDateTime}
          onChange={(specialOccasion) => update({ specialOccasion })}
          onBack={backToSummary}
          onNext={backToSummary}
          onSkip={() => applyAndReturn({ specialOccasion: EMPTY_SPECIAL_OCCASION })}
          canAdvance={canAdvanceFrom("occasion", wizardView)}
        />
      );
    case "pace":
      return (
        <PaceStep
          value={data.travelPace}
          onChange={(travelPace) => update({ travelPace })}
          onBack={backToSummary}
          onNext={backToSummary}
          onSkip={() => applyAndReturn({ travelPace: null })}
        />
      );
    case "context":
      return (
        <ContextStep
          value={data.travelContext}
          onChange={(travelContext) => update({ travelContext })}
          onBack={backToSummary}
          onNext={backToSummary}
        />
      );
    case "accommodation":
      return (
        <AccommodationStep
          countryCode={destination?.countryCode ?? null}
          cityName={cityName}
          value={data.accommodation}
          onChange={(accommodation) => update({ accommodation })}
          onBack={backToSummary}
          onNext={backToSummary}
          onSkip={() => applyAndReturn({ accommodation: { type: "unknown" } })}
        />
      );
    default:
      break;
  }

  const duration = data.startDateTime && data.endDateTime && data.endDateTime > data.startDateTime
    ? describeDuration(data.startDateTime, data.endDateTime)
    : null;
  const datesText = data.startDateTime && data.endDateTime
    ? `${formatHumanDateTime(data.startDateTime)} → ${formatHumanDateTime(data.endDateTime)}${duration ? ` · ${duration}` : ""}`
    : "Sin fechas todavía";
  const travelersText = data.expectedTravelers
    ? `${data.expectedTravelers} ${data.expectedTravelers === 1 ? "persona" : "personas"}`
    : "Sin indicar";
  const names = cleanTravelerNames(data);
  const occasion = buildSpecialOccasion(data.specialOccasion);
  const occasionText = occasion
    ? [specialOccasionLabel(occasion.kind), occasion.date ? `el ${formatHumanDate(`${occasion.date}T12:00`)}` : null]
        .filter(Boolean)
        .join(", ")
    : "Sin fecha especial";
  const paceText = data.travelPace ? travelPaceLabel(data.travelPace) ?? "Sin ritmo elegido" : "Sin ritmo elegido";
  const accommodationText = data.accommodation && data.accommodation.type !== "unknown"
    ? `Empiezan cada día en ${data.accommodation.name ?? data.accommodation.neighborhood ?? data.accommodation.address ?? "su alojamiento"}`
    : "Todavía no eligieron dónde empezará cada día";

  const items: Array<{ step: EditStep; label: string; text: string; className: string }> = [
    { step: "title", label: "título", text: data.title || "Sin título", className: "story-cover-place" },
    { step: "arrival", label: "fechas", text: datesText, className: "story-cover-dates" },
    { step: "travelers", label: "cantidad de personas", text: travelersText, className: "story-cover-note" },
    { step: "names", label: "nombres", text: names.length ? joinNames(names) : "Sin nombres", className: "story-cover-note" },
    { step: "occasion", label: "fecha especial", text: occasionText, className: "story-cover-note" },
    { step: "pace", label: "ritmo", text: paceText, className: "story-cover-note" },
    { step: "accommodation", label: "alojamiento", text: accommodationText, className: "story-cover-note" },
    { step: "context", label: "contexto", text: data.travelContext.trim() ? `“${data.travelContext.trim()}”` : "Sin contexto", className: "story-cover-context" },
  ];

  return (
    <WizardShell
      eyebrow="Editar viaje"
      question="¿Qué quieren cambiar?"
      onBack={() => navigate(tripHomeUrl(trip.id))}
      onNext={handleSave}
      nextLabel="Guardar cambios"
      nextLoading={save.isPending}
      nextDisabled={!hasChanges}
    >
      <div className="story-cover">
        {items
          .filter((item) => isEditStepApplicable(item.step, trip))
          .map((item) => (
            <button
              key={item.step}
              type="button"
              className={item.className}
              aria-label={`Cambiar ${item.label}, actualmente ${item.text}`}
              onClick={() => {
                setError(null);
                setView(item.step);
              }}
            >
              {item.text}
            </button>
          ))}
        <p className="story-cover-hint">
          {formatDestination(trip.destination)} · El destino no cambia: otro destino es otro viaje.
        </p>
        {willAdjustStory && (
          <p className="story-cover-hint" role="status">
            Con las nuevas fechas vamos a ajustar su historia con calma. Mientras tanto, la de ahora sigue aquí.
          </p>
        )}
      </div>
      {error && <p className="trips-error" role="alert">{error}</p>}
    </WizardShell>
  );
}
