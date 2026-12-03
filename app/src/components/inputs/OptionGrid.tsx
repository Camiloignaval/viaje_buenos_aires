import { useId } from "react";
import type { TravelOption } from "@/features/trips/data/travelOptions";

interface Props {
  legend: string;
  options: TravelOption[];
  selected: string[];
  onChange: (next: string[]) => void;
  multiple?: boolean;
  maxSelected?: number;
}

// Grilla de chips seleccionables — single-select (radiogroup) o multi-select
// con tope (group). Nunca administrativa: sin checkboxes, solo texto + emoji
// con un borde dorado tenue cuando está elegido.
export function OptionGrid({ legend, options, selected, onChange, multiple = false, maxSelected }: Props) {
  const baseId = useId();

  function handleClick(value: string) {
    if (!multiple) {
      onChange([value]);
      return;
    }
    if (selected.includes(value)) {
      onChange(selected.filter((item) => item !== value));
      return;
    }
    if (maxSelected != null && selected.length >= maxSelected) {
      return;
    }
    onChange([...selected, value]);
  }

  return (
    <fieldset className="option-grid">
      <legend className="option-grid-legend">{legend}</legend>
      <div className="option-grid-list" role={multiple ? "group" : "radiogroup"} aria-label={legend}>
        {options.map((option) => {
          const isSelected = selected.includes(option.value);
          const isDisabled = multiple && !isSelected && maxSelected != null && selected.length >= maxSelected;
          const descriptionId = option.description ? `${baseId}-${option.value}-description` : undefined;
          return (
            <button
              key={option.value}
              type="button"
              role={multiple ? undefined : "radio"}
              aria-checked={multiple ? undefined : isSelected}
              aria-pressed={multiple ? isSelected : undefined}
              aria-describedby={descriptionId}
              className={`option-chip${isSelected ? " is-selected" : ""}`}
              disabled={isDisabled}
              onClick={() => handleClick(option.value)}
            >
              <span className="option-chip-emoji" aria-hidden="true">
                {option.emoji}
              </span>
              <span className="option-chip-label">{option.label}</span>
              {/* La descripción se ve igual, pero no forma parte del nombre
                  accesible: aria-hidden la saca del contenido y
                  aria-describedby la anuncia como descripción. */}
              {option.description && (
                <span id={descriptionId} className="option-chip-description" aria-hidden="true">
                  {option.description}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
