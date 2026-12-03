import { WizardShell } from "@/components/wizard/WizardShell";
import { TRAVELER_NAME_MAX_LENGTH } from "../../data/travelOptions";

interface Props {
  /** Cuántos campos mostrar (personas del viaje, con tope de 8). */
  slots: number;
  value: string[];
  onChange: (value: string[]) => void;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
}

// Opcional: con los nombres, la historia puede nombrarlos en vez de decir
// "ustedes". Nunca bloquea avanzar; "Omitir por ahora" sigue de inmediato.
export function NamesStep({ slots, value, onChange, onBack, onNext, onSkip }: Props) {
  function updateAt(index: number, name: string) {
    const next = Array.from({ length: slots }, (_, i) => value[i] ?? "");
    next[index] = name;
    onChange(next);
  }

  return (
    <WizardShell
      question="¿Cómo se llaman?"
      onBack={onBack}
      onNext={onNext}
      extraAction={
        <button type="button" className="trip-form-cancel" onClick={onSkip}>
          Omitir por ahora
        </button>
      }
    >
      <p className="combobox-helper">Así podremos nombrarlos en su historia. Es opcional.</p>
      {Array.from({ length: slots }, (_, index) => {
        const id = `wizard-traveler-name-${index}`;
        return (
          <div key={id} className="wizard-name-field">
            <label htmlFor={id}>{slots === 1 ? "Nombre" : `Persona ${index + 1}`}</label>
            <input
              id={id}
              type="text"
              autoComplete="off"
              autoFocus={index === 0}
              maxLength={TRAVELER_NAME_MAX_LENGTH}
              value={value[index] ?? ""}
              onChange={(event) => updateAt(index, event.target.value)}
            />
          </div>
        );
      })}
    </WizardShell>
  );
}
