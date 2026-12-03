import { OptionGrid } from "@/components/inputs/OptionGrid";
import { SelectField } from "@/components/inputs/SelectField";
import { WizardShell } from "@/components/wizard/WizardShell";
import { SPECIAL_OCCASION_NOTE_MAX_LENGTH, SPECIAL_OCCASION_OPTIONS } from "../../data/travelOptions";
import type { CreateTripSpecialOccasionKind } from "../../api/tripsApi";
import { formatCalendarDate } from "./datePickerUtils";
import { isDateWithinTrip, tripCalendarDays, type WizardSpecialOccasion } from "./wizardData";

interface Props {
  value: WizardSpecialOccasion;
  startDateTime: string;
  endDateTime: string;
  onChange: (value: WizardSpecialOccasion) => void;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
  canAdvance: boolean;
}

const NO_PRECISE_DAY = "";

// Opcional: un cumpleaños, un aniversario o una propuesta dentro del viaje.
// El día solo se puede elegir entre las fechas del viaje (nunca fuera), y
// "Omitir por ahora" limpia todo y avanza sin preguntar más.
export function OccasionStep({ value, startDateTime, endDateTime, onChange, onBack, onNext, onSkip, canAdvance }: Props) {
  const dateOutsideTrip = Boolean(value.kind && value.date && !isDateWithinTrip(value.date, startDateTime, endDateTime));
  const dayOptions = [
    { value: NO_PRECISE_DAY, label: "Sin un día preciso" },
    ...tripCalendarDays(startDateTime, endDateTime).map((day) => ({ value: day, label: formatCalendarDate(day) })),
  ];

  return (
    <WizardShell
      question="¿Hay una fecha especial en el viaje?"
      onBack={onBack}
      onNext={onNext}
      nextDisabled={!canAdvance}
      extraAction={
        <button type="button" className="trip-form-cancel" onClick={onSkip}>
          {value.kind ? "Quitar y seguir" : "Omitir por ahora"}
        </button>
      }
    >
      <p className="combobox-helper">Si la hay, la tendremos presente con cuidado. Es opcional.</p>
      <OptionGrid
        legend="Fecha especial"
        options={SPECIAL_OCCASION_OPTIONS}
        selected={value.kind ? [value.kind] : []}
        onChange={(next) => next[0] && onChange({ ...value, kind: next[0] as CreateTripSpecialOccasionKind })}
      />

      {value.kind && (
        <>
          <SelectField
            id="wizard-occasion-date"
            className="trip-select-field"
            label="¿Qué día?"
            value={value.date}
            options={dayOptions}
            onChange={(date) => onChange({ ...value, date })}
          />
          {dateOutsideTrip && (
            <p className="trips-error" role="alert">
              Ese día quedó fuera de las fechas del viaje. Elige otro o deja &quot;Sin un día preciso&quot;.
            </p>
          )}
          <label htmlFor="wizard-occasion-note">Una nota (opcional)</label>
          <textarea
            id="wizard-occasion-note"
            rows={2}
            maxLength={SPECIAL_OCCASION_NOTE_MAX_LENGTH}
            placeholder="Es el cumpleaños de Ana. Le encantan las sorpresas pequeñas."
            value={value.note}
            onChange={(event) => onChange({ ...value, note: event.target.value })}
          />
          <p className="combobox-helper context-char-count">
            {value.note.length}/{SPECIAL_OCCASION_NOTE_MAX_LENGTH}
          </p>
        </>
      )}
    </WizardShell>
  );
}
