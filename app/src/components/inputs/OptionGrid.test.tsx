import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OptionGrid } from "./OptionGrid";

const OPTIONS = [
  { value: "slow", emoji: "🌙", label: "Con calma", description: "Pocos planes por día." },
  { value: "fast", emoji: "⚡", label: "Intenso" },
];

describe("OptionGrid · accesibilidad", () => {
  it("la descripción es aria-describedby, no parte del nombre accesible", () => {
    render(<OptionGrid legend="Ritmo" options={OPTIONS} selected={["slow"]} onChange={() => {}} />);

    const radio = screen.getByRole("radio", { name: "Con calma" });
    expect(radio).toHaveAccessibleName("Con calma");
    expect(radio).toHaveAccessibleDescription("Pocos planes por día.");
    expect(radio).toHaveAttribute("aria-checked", "true");

    // Visualmente sigue igual: la descripción se renderiza dentro del chip.
    const description = screen.getByText("Pocos planes por día.");
    expect(description).toHaveClass("option-chip-description");
    expect(radio).toContainElement(description);
    expect(radio.getAttribute("aria-describedby")).toBe(description.id);
  });

  it("las opciones sin descripción no llevan aria-describedby", () => {
    render(<OptionGrid legend="Ritmo" options={OPTIONS} selected={[]} onChange={() => {}} />);
    const radio = screen.getByRole("radio", { name: "Intenso" });
    expect(radio).not.toHaveAttribute("aria-describedby");
    expect(radio).toHaveAccessibleDescription("");
  });

  it("ids únicos entre dos grillas con las mismas opciones", () => {
    render(
      <>
        <OptionGrid legend="A" options={OPTIONS} selected={[]} onChange={() => {}} />
        <OptionGrid legend="B" options={OPTIONS} selected={[]} onChange={() => {}} />
      </>,
    );
    const [first, second] = screen.getAllByRole("radio", { name: "Con calma" });
    expect(first.getAttribute("aria-describedby")).not.toBe(second.getAttribute("aria-describedby"));
  });

  it("multi-selección: aria-pressed y nombre sin descripción", async () => {
    const onChange = vi.fn();
    render(<OptionGrid legend="Estilo" options={OPTIONS} selected={[]} onChange={onChange} multiple />);
    const button = screen.getByRole("button", { name: "Con calma" });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveAccessibleDescription("Pocos planes por día.");
    await userEvent.setup().click(button);
    expect(onChange).toHaveBeenCalledWith(["slow"]);
  });
});
