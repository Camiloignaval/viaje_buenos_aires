import { describe, it, expect } from "vitest";
import { tripWizardSchema } from "./tripSchemas";

const BA_DESTINATION = {
  countryCode: "AR",
  countryName: "Argentina",
  cityId: "nomi-111",
  cityName: "Buenos Aires",
  latitude: -34.6037,
  longitude: -58.3816,
  timezone: "America/Argentina/Buenos_Aires",
};

function validPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: "Buenos Aires",
    destination: BA_DESTINATION,
    startDateTime: "2026-07-18T09:30",
    endDateTime: "2026-07-21T22:00",
    travelCompanions: "partner",
    expectedTravelers: 2,
    travelReason: "honeymoon",
    travelStyle: ["romantic"],
    travelBudgetStyle: "balanced",
    ...overrides,
  };
}

describe("tripWizardSchema", () => {
  it("exige título con el mensaje original", () => {
    const result = tripWizardSchema.safeParse(validPayload({ title: "  " }));
    expect(result.success).toBe(false);
    if (!result.success) {
      const titleIssue = result.error.issues.find((i) => i.path[0] === "title");
      expect(titleIssue?.message).toBe("El viaje necesita un título.");
    }
  });

  it("exige un destino estructurado válido", () => {
    const result = tripWizardSchema.safeParse(
      validPayload({ destination: { ...BA_DESTINATION, cityName: "" } }),
    );
    expect(result.success).toBe(false);
  });

  it("exige que el regreso sea posterior a la llegada", () => {
    const result = tripWizardSchema.safeParse(
      validPayload({ startDateTime: "2026-07-18T22:00", endDateTime: "2026-07-18T09:30" }),
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      const issue = result.error.issues.find((i) => i.path[0] === "endDateTime");
      expect(issue?.message).toBe("La vuelta debe ser después de la llegada.");
    }
  });

  it("permite viajes que empiezan y terminan el mismo día", () => {
    const result = tripWizardSchema.safeParse(
      validPayload({ startDateTime: "2026-07-18T09:00", endDateTime: "2026-07-18T21:00" }),
    );
    expect(result.success).toBe(true);
  });

  it("acepta un payload completo con alojamiento y contexto opcionales", () => {
    const result = tripWizardSchema.safeParse(
      validPayload({
        accommodation: { type: "hotel", name: "Hotel Alaia" },
        travelContext: "Nos gusta caminar.",
      }),
    );
    expect(result.success).toBe(true);
  });

  it("rechaza travelContext más largo que el límite", () => {
    const result = tripWizardSchema.safeParse(validPayload({ travelContext: "x".repeat(501) }));
    expect(result.success).toBe(false);
  });

  it("recorta espacios del título", () => {
    const result = tripWizardSchema.safeParse(validPayload({ title: "  Buenos Aires 2026  " }));
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Buenos Aires 2026");
    }
  });

  it("rechaza travelCompanions, travelReason y travelBudgetStyle inválidos", () => {
    expect(tripWizardSchema.safeParse(validPayload({ travelCompanions: "mascotas" })).success).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ travelReason: "fiesta" })).success).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ travelBudgetStyle: "infinito" })).success).toBe(false);
  });

  it("exige entre 1 y 2 estilos de viaje", () => {
    expect(tripWizardSchema.safeParse(validPayload({ travelStyle: [] })).success).toBe(false);
    expect(
      tripWizardSchema.safeParse(validPayload({ travelStyle: ["romantic", "cultural", "nature"] })).success,
    ).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ travelStyle: ["romantic", "cultural"] })).success).toBe(true);
  });

  it("exige travelBudget cuando travelBudgetStyle es 'defined'", () => {
    const withoutBudget = tripWizardSchema.safeParse(validPayload({ travelBudgetStyle: "defined" }));
    expect(withoutBudget.success).toBe(false);

    const withBudget = tripWizardSchema.safeParse(
      validPayload({
        travelBudgetStyle: "defined",
        travelBudget: { amount: 1500, currency: "USD", style: "defined" },
      }),
    );
    expect(withBudget.success).toBe(true);
  });

  it("acepta los motivos aniversario y otro", () => {
    expect(tripWizardSchema.safeParse(validPayload({ travelReason: "anniversary" })).success).toBe(true);
    expect(tripWizardSchema.safeParse(validPayload({ travelReason: "other" })).success).toBe(true);
  });

  it("personas: solo enteros entre 1 y 50", () => {
    expect(tripWizardSchema.safeParse(validPayload({ expectedTravelers: 2.5 })).success).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ expectedTravelers: 51 })).success).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ expectedTravelers: 50 })).success).toBe(true);
  });

  it("travelerNames: opcional, hasta 8, ≤40 caracteres y nunca más que personas", () => {
    expect(tripWizardSchema.safeParse(validPayload({ travelerNames: ["Ana", "Tomás"] })).success).toBe(true);
    expect(tripWizardSchema.safeParse(validPayload({ travelerNames: ["Ana", "Tomás", "Luz"] })).success).toBe(false);
    expect(tripWizardSchema.safeParse(validPayload({ travelerNames: ["a".repeat(41)] })).success).toBe(false);
    expect(
      tripWizardSchema.safeParse(validPayload({ expectedTravelers: 10, travelerNames: Array(9).fill("Ana") })).success,
    ).toBe(false);
  });

  it("specialOccasion: tipo conocido, fecha dentro del viaje y nota ≤140", () => {
    const ok = validPayload({ specialOccasion: { kind: "birthday", date: "2026-07-19", note: "Cumple de Ana" } });
    expect(tripWizardSchema.safeParse(ok).success).toBe(true);
    expect(tripWizardSchema.safeParse(validPayload({ specialOccasion: { kind: "proposal" } })).success).toBe(true);

    const outside = tripWizardSchema.safeParse(validPayload({ specialOccasion: { kind: "birthday", date: "2026-07-25" } }));
    expect(outside.success).toBe(false);
    if (!outside.success) {
      expect(outside.error.issues[0].message).toBe("La fecha especial tiene que estar dentro del viaje.");
    }
    expect(tripWizardSchema.safeParse(validPayload({ specialOccasion: { kind: "wedding" } })).success).toBe(false);
    expect(
      tripWizardSchema.safeParse(validPayload({ specialOccasion: { kind: "other", note: "x".repeat(141) } })).success,
    ).toBe(false);
  });

  it("travelPace: slow, balanced o intense", () => {
    expect(tripWizardSchema.safeParse(validPayload({ travelPace: "slow" })).success).toBe(true);
    expect(tripWizardSchema.safeParse(validPayload({ travelPace: "turbo" })).success).toBe(false);
  });
});
