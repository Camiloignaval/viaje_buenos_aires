import { OptionGrid } from "@/components/inputs/OptionGrid";
import { WizardShell } from "@/components/wizard/WizardShell";
import { TRAVEL_PACE_OPTIONS } from "../../data/travelOptions";
import type { CreateTripTravelPace } from "../../api/tripsApi";

interface Props {
  value: CreateTripTravelPace | null;
  onChange: (value: CreateTripTravelPace) => void;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
}

// Opcional: el ritmo ayuda a no llenar de más (o de menos) cada día.
export function PaceStep({ value, onChange, onBack, onNext, onSkip }: Props) {
  return (
    <WizardShell
      question="¿A qué ritmo les gustaría vivirlo?"
      onBack={onBack}
      onNext={onNext}
      extraAction={
        <button type="button" className="trip-form-cancel" onClick={onSkip}>
          Omitir por ahora
        </button>
      }
    >
      <OptionGrid
        legend="Ritmo del viaje"
        options={TRAVEL_PACE_OPTIONS}
        selected={value ? [value] : []}
        onChange={(next) => next[0] && onChange(next[0] as CreateTripTravelPace)}
      />
    </WizardShell>
  );
}
