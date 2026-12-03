import { WizardShell } from "@/components/wizard/WizardShell";
import { MAX_EXPECTED_TRAVELERS } from "../../data/travelOptions";
import { isValidTravelersCount } from "./wizardData";

interface Props {
  value: number | null;
  onChange: (value: number | null) => void;
  onBack: () => void;
  onNext: () => void;
  canAdvance: boolean;
}

export const TRAVELERS_RANGE_MESSAGE = `Escribe un número entero entre 1 y ${MAX_EXPECTED_TRAVELERS}.`;

// El rango se valida aquí mismo (no recién al crear el viaje): 2,5 o 51
// muestran un aviso tranquilo bajo el campo y "Continuar" espera.
export function TravelersStep({ value, onChange, onBack, onNext, canAdvance }: Props) {
  const showError = value != null && !isValidTravelersCount(value);

  return (
    <WizardShell
      question="¿Cuántas personas compartirán esta historia?"
      onBack={onBack}
      onNext={onNext}
      nextDisabled={!canAdvance}
    >
      <label htmlFor="wizard-travelers-input">Personas</label>
      <input
        id="wizard-travelers-input"
        type="number"
        inputMode="numeric"
        min={1}
        max={MAX_EXPECTED_TRAVELERS}
        step={1}
        autoFocus
        value={value ?? ""}
        aria-invalid={showError || undefined}
        aria-describedby={showError ? "wizard-travelers-error" : undefined}
        onChange={(event) => {
          const raw = event.target.value;
          onChange(raw === "" ? null : Number(raw));
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && canAdvance) {
            event.preventDefault();
            onNext();
          }
        }}
      />
      {showError && (
        <p id="wizard-travelers-error" className="trips-error" role="alert">
          {TRAVELERS_RANGE_MESSAGE}
        </p>
      )}
    </WizardShell>
  );
}
