import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useCreateTrip } from "../hooks/useCreateTrip";
import { tripHomeUrl } from "../lib/tripUrl";
import type { Trip } from "../types";
import type { CreateTripInput } from "../api/tripsApi";
import { tripWizardSchema } from "../validation/tripSchemas";
import {
  EMPTY_SPECIAL_OCCASION,
  INITIAL_WIZARD_DATA,
  WIZARD_STEPS,
  canAdvanceFrom,
  companionsPatch,
  isStepApplicable,
  nextStepIndex,
  previousStepIndex,
  buildCreateTripInput,
  travelerNameSlots,
  type WizardData,
  type WizardStep,
} from "./wizard/wizardData";
import { TitleStep } from "./wizard/TitleStep";
import { CountryStep } from "./wizard/CountryStep";
import { CityStep } from "./wizard/CityStep";
import { ArrivalStep } from "./wizard/ArrivalStep";
import { DepartureStep } from "./wizard/DepartureStep";
import { AccommodationStep } from "./wizard/AccommodationStep";
import { CompanionsStep } from "./wizard/CompanionsStep";
import { TravelersStep } from "./wizard/TravelersStep";
import { NamesStep } from "./wizard/NamesStep";
import { ReasonStep } from "./wizard/ReasonStep";
import { OccasionStep } from "./wizard/OccasionStep";
import { StyleStep } from "./wizard/StyleStep";
import { PaceStep } from "./wizard/PaceStep";
import { BudgetStyleStep } from "./wizard/BudgetStyleStep";
import { BudgetAmountStep } from "./wizard/BudgetAmountStep";
import { ContextStep } from "./wizard/ContextStep";
import { SummaryStep } from "./wizard/SummaryStep";
import { StoryBeginning } from "./wizard/StoryBeginning";
import "./wizard/createTripWizard.css";

interface Props {
  onCancel: () => void;
  /** Solo galería de estados y tests: arrancar con datos/paso ya avanzados. */
  initialData?: Partial<WizardData>;
  initialStep?: WizardStep;
}

// Paso al que lleva cada dato del resumen cuando ese paso no aplica (p. ej.
// "personas" para pareja/solo se edita desde la compañía).
const STEP_FALLBACK: Partial<Record<WizardStep, WizardStep>> = {
  travelers: "companions",
  names: "companions",
};

// Validación final del payload YA armado (red de seguridad antes del POST).
// El mensaje es tranquilo: invita a revisar un dato, nunca culpa.
function validatePayload(data: WizardData): { input: CreateTripInput } | { error: string } {
  let input: CreateTripInput;
  try {
    input = buildCreateTripInput(data);
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Falta completar algún dato del viaje." };
  }
  const parsed = tripWizardSchema.safeParse(input);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Hay un dato que no quedó del todo bien.";
    return { error: `Antes de crear el viaje, revisemos un detalle: ${message}` };
  }
  return { input };
}

// El primer encuentro de Alaia con una historia: una conversación por
// pantalla (spec "Alaia"), nunca un formulario. El estado vive acá arriba —
// "volver" nunca pierde datos ya ingresados. Tras el resumen, una transición
// narrativa (StoryBeginning) mientras se crea el viaje.
export function CreateTripWizard(props: Props) {
  return (
    <div className="create-trip-wizard">
      <CreateTripWizardFlow {...props} />
    </div>
  );
}

function CreateTripWizardFlow({ onCancel, initialData, initialStep }: Props) {
  const [stepIndex, setStepIndex] = useState(() => Math.max(0, initialStep ? WIZARD_STEPS.indexOf(initialStep) : 0));
  const [data, setData] = useState<WizardData>(() => ({ ...INITIAL_WIZARD_DATA, ...initialData }));
  const [phase, setPhase] = useState<"wizard" | "beginning">("wizard");
  const [validationError, setValidationError] = useState<string | null>(null);
  const pendingInput = useRef<CreateTripInput | null>(null);
  const create = useCreateTrip();
  const navigate = useNavigate();

  const step = WIZARD_STEPS[stepIndex];
  const canAdvance = canAdvanceFrom(step, data);

  function update(patch: Partial<WizardData>) {
    setData((current) => ({ ...current, ...patch }));
  }

  function goBack() {
    if (stepIndex === 0) {
      onCancel();
      return;
    }
    setStepIndex((index) => previousStepIndex(index, data));
  }

  function goNext() {
    if (!canAdvanceFrom(step, data)) return;
    setStepIndex((index) => nextStepIndex(index, data));
  }

  // Atajo para pasos opcionales ("Omitir por ahora"): guarda y avanza en un
  // solo gesto. Calcula el siguiente paso con los datos YA actualizados.
  function advanceWith(patch: Partial<WizardData>) {
    const nextData = { ...data, ...patch };
    setData(nextData);
    setStepIndex((index) => nextStepIndex(index, nextData));
  }

  function goToStep(target: WizardStep) {
    const resolved = isStepApplicable(target, data) ? target : (STEP_FALLBACK[target] ?? target);
    const index = WIZARD_STEPS.indexOf(resolved);
    if (index >= 0) setStepIndex(index);
  }

  function handleBegin() {
    const result = validatePayload(data);
    if ("error" in result) {
      setValidationError(result.error);
      return;
    }
    setValidationError(null);
    pendingInput.current = result.input;
    setPhase("beginning");
  }

  async function createTrip() {
    const { trip } = await create.mutateAsync(pendingInput.current ?? buildCreateTripInput(data));
    return trip;
  }

  function handleStorySuccess(trip: Trip) {
    // Tras crear el viaje se aterriza en SU Portada (/trips/:id), no en la lista
    // general (navegación SPA, sin recarga). Si algún día existe la Micro
    // Signature (`lib/creationSignature`), este es el lugar para intercalarla
    // ANTES de navegar.
    navigate(tripHomeUrl(trip.id));
  }

  function handleStoryError() {
    setPhase("wizard"); // vuelve al resumen; create.isError alimenta el mensaje ahí.
  }

  if (phase === "beginning") {
    return (
      <StoryBeginning
        run={createTrip}
        onSuccess={handleStorySuccess}
        onError={handleStoryError}
        solo={data.travelCompanions === "solo"}
      />
    );
  }

  switch (step) {
    case "title":
      return (
        <TitleStep
          value={data.title}
          onChange={(title) => update({ title })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "country":
      return (
        <CountryStep
          value={data.country}
          onChange={(country) =>
            update({ country, city: data.country?.code === country.code ? data.city : null })
          }
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "city":
      return (
        <CityStep
          countryCode={data.country?.code ?? null}
          value={data.city}
          onChange={(city) => update({ city })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "arrival":
      return (
        <ArrivalStep
          value={data.startDateTime}
          cityName={data.city?.name ?? null}
          timeZone={data.city?.timezone}
          onChange={(startDateTime) => update({ startDateTime })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "departure":
      return (
        <DepartureStep
          value={data.endDateTime}
          minDateTime={data.startDateTime}
          cityName={data.city?.name ?? null}
          timeZone={data.city?.timezone}
          onChange={(endDateTime) => update({ endDateTime })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "accommodation":
      return (
        <AccommodationStep
          countryCode={data.city?.countryCode ?? null}
          cityName={data.city?.name ?? null}
          value={data.accommodation}
          onChange={(accommodation) => update({ accommodation })}
          onBack={goBack}
          onNext={goNext}
          onSkip={() => advanceWith({ accommodation: { type: "unknown" } })}
        />
      );
    case "companions":
      return (
        <CompanionsStep
          value={data.travelCompanions}
          onChange={(travelCompanions) => update(companionsPatch(data, travelCompanions))}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "travelers":
      return (
        <TravelersStep
          value={data.expectedTravelers}
          onChange={(expectedTravelers) => update({ expectedTravelers })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "names":
      return (
        <NamesStep
          slots={travelerNameSlots(data)}
          value={data.travelerNames}
          onChange={(travelerNames) => update({ travelerNames })}
          onBack={goBack}
          onNext={goNext}
          onSkip={() => advanceWith({ travelerNames: [] })}
        />
      );
    case "reason":
      return (
        <ReasonStep
          value={data.travelReason}
          onChange={(travelReason) => update({ travelReason })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "occasion":
      return (
        <OccasionStep
          value={data.specialOccasion}
          startDateTime={data.startDateTime}
          endDateTime={data.endDateTime}
          onChange={(specialOccasion) => update({ specialOccasion })}
          onBack={goBack}
          onNext={goNext}
          onSkip={() => advanceWith({ specialOccasion: EMPTY_SPECIAL_OCCASION })}
          canAdvance={canAdvance}
        />
      );
    case "style":
      return (
        <StyleStep
          value={data.travelStyle}
          onChange={(travelStyle) => update({ travelStyle })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "pace":
      return (
        <PaceStep
          value={data.travelPace}
          onChange={(travelPace) => update({ travelPace })}
          onBack={goBack}
          onNext={goNext}
          onSkip={() => advanceWith({ travelPace: null })}
        />
      );
    case "budgetStyle":
      return (
        <BudgetStyleStep
          value={data.travelBudgetStyle}
          onChange={(travelBudgetStyle) => update({ travelBudgetStyle })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "budgetAmount":
      return (
        <BudgetAmountStep
          amount={data.budgetAmount}
          currency={data.budgetCurrency}
          onChangeAmount={(budgetAmount) => update({ budgetAmount })}
          onChangeCurrency={(budgetCurrency) => update({ budgetCurrency })}
          onBack={goBack}
          onNext={goNext}
          canAdvance={canAdvance}
        />
      );
    case "context":
      return (
        <ContextStep
          value={data.travelContext}
          onChange={(travelContext) => update({ travelContext })}
          onBack={goBack}
          onNext={goNext}
        />
      );
    case "summary":
      return (
        <SummaryStep
          data={data}
          onEditStep={(target) => {
            setValidationError(null);
            goToStep(target);
          }}
          onBack={goBack}
          onBegin={handleBegin}
          submitError={
            validationError ??
            (create.isError
              ? create.error instanceof Error
                ? create.error.message
                : "No se pudo crear el viaje."
              : null)
          }
        />
      );
    default:
      return null;
  }
}
