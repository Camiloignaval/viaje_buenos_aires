import { describe, expect, it } from "vitest";
import { formatPlaceLabel, isSamePlaceName } from "./placeLabel";

describe("formatPlaceLabel", () => {
  it("omite la región cuando se llama igual que la ciudad", () => {
    expect(formatPlaceLabel("Lisboa", "Lisboa", "Portugal")).toBe("Lisboa, Portugal");
  });

  it("compara sin distinguir tildes ni mayúsculas", () => {
    expect(formatPlaceLabel("Bogotá", "bogota", "Colombia")).toBe("Bogotá, Colombia");
    expect(isSamePlaceName("  São Paulo ", "sao paulo")).toBe(true);
  });

  it("mantiene la región cuando aporta información", () => {
    expect(formatPlaceLabel("Valparaíso", "Valparaíso Region", "Chile")).toBe("Valparaíso, Valparaíso Region, Chile");
    expect(formatPlaceLabel("Mendoza", "Mendoza", "Argentina")).toBe("Mendoza, Argentina");
    expect(formatPlaceLabel("Córdoba", "Andalucía", "España")).toBe("Córdoba, Andalucía, España");
  });

  it("tolera datos faltantes", () => {
    expect(formatPlaceLabel("Lima", undefined, "Perú")).toBe("Lima, Perú");
    expect(formatPlaceLabel("Singapur", "Singapur", "Singapur")).toBe("Singapur");
    expect(formatPlaceLabel(null, null, null)).toBe("");
  });
});
