import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { CompanionsStep } from "./CompanionsStep";
import { ReasonStep } from "./ReasonStep";
import { StyleStep } from "./StyleStep";
import { BudgetStyleStep } from "./BudgetStyleStep";
import {
  TRAVEL_BUDGET_STYLE_OPTIONS,
  TRAVEL_COMPANIONS_OPTIONS,
  TRAVEL_REASON_OPTIONS,
  TRAVEL_STYLE_OPTIONS,
} from "../../data/travelOptions";

const noop = () => {};

// Las opciones son chips con emoji: el lector de pantalla debe oír el texto
// ("Mi pareja"), nunca el emoji, y saber si está elegida.
describe("opciones del wizard · accesibilidad", () => {
  it("compañía: radiogroup con nombres de texto y aria-checked", () => {
    render(<CompanionsStep value="partner" onChange={noop} onBack={noop} onNext={noop} canAdvance />);
    const group = screen.getByRole("radiogroup", { name: "Compañía de viaje" });
    for (const option of TRAVEL_COMPANIONS_OPTIONS) {
      const radio = within(group).getByRole("radio", { name: option.label });
      expect(radio).toHaveAttribute("aria-checked", option.value === "partner" ? "true" : "false");
      expect(radio.querySelector(".option-chip-emoji")).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("motivo: incluye aniversario y otro motivo, con nombres de texto", () => {
    render(<ReasonStep value={null} onChange={noop} onBack={noop} onNext={noop} canAdvance={false} />);
    const group = screen.getByRole("radiogroup", { name: "Motivo del viaje" });
    for (const option of TRAVEL_REASON_OPTIONS) {
      expect(within(group).getByRole("radio", { name: option.label })).toHaveAttribute("aria-checked", "false");
    }
    expect(within(group).getByRole("radio", { name: "Aniversario" })).toBeInTheDocument();
    expect(within(group).getByRole("radio", { name: "Otro motivo" })).toBeInTheDocument();
  });

  it("estilo: multi-selección con aria-pressed", () => {
    render(<StyleStep value={["cultural"]} onChange={noop} onBack={noop} onNext={noop} canAdvance />);
    for (const option of TRAVEL_STYLE_OPTIONS) {
      const button = screen.getByRole("button", { name: option.label });
      expect(button).toHaveAttribute("aria-pressed", option.value === "cultural" ? "true" : "false");
    }
  });

  it("forma de vivir el viaje: el nombre empieza por la etiqueta, sin emoji", () => {
    render(<BudgetStyleStep value="simple" onChange={noop} onBack={noop} onNext={noop} canAdvance />);
    for (const option of TRAVEL_BUDGET_STYLE_OPTIONS) {
      const radio = screen.getByRole("radio", { name: new RegExp(`^${option.label}`) });
      expect(radio).toHaveAttribute("aria-checked", option.value === "simple" ? "true" : "false");
      expect(radio).not.toHaveAccessibleName(new RegExp(option.emoji));
    }
  });
});
