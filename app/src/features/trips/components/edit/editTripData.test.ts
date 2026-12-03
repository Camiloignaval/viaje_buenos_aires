import { describe, expect, it } from "vitest";
import type { Trip } from "../../types";
import { buildTripPatch, datesChanged, editDataFromTrip, tripEditUrl, validateEdit } from "./editTripData";

const base: Trip = {
  id: "trip-1",
  title: "Lisboa",
  destination: "Lisboa",
  baseStoryId: null,
  status: "active",
  role: "owner",
  updatedAt: "2026-07-01T12:00:00.000Z",
  startDateTime: "2027-03-01T10:00",
  endDateTime: "2027-03-05T18:00",
  travelCompanions: "friends",
  expectedTravelers: 3,
  travelerNames: ["Ana", "Luis"],
  specialOccasion: { kind: "birthday", date: "2027-03-03" },
  members: [{ userId: "u1", role: "owner", joinedAt: "x" }, { userId: "u2", role: "editor", joinedAt: "x" }],
};

describe("editTripData", () => {
  it("sin cambios no arma patch", () => {
    expect(buildTripPatch(editDataFromTrip(base), base)).toEqual({});
    expect(tripEditUrl("a b")).toBe("/trips/a%20b/editar");
  });

  it("envía solo lo que cambió y detecta cambios de fechas", () => {
    const data = { ...editDataFromTrip(base), endDateTime: "2027-03-06T18:00", travelerNames: ["Ana", "Luis", "Sol"] };
    const patch = buildTripPatch(data, base);
    expect(patch).toEqual({ endDateTime: "2027-03-06T18:00", travelerNames: ["Ana", "Luis", "Sol"] });
    expect(datesChanged(patch)).toBe(true);
    expect(datesChanged({ title: "x" })).toBe(false);
  });

  it("los opcionales vaciados viajan vacíos para que el server los quite", () => {
    const data = { ...editDataFromTrip(base), travelerNames: [], specialOccasion: { kind: null, date: "", note: "" } };
    expect(buildTripPatch(data, base)).toEqual({ travelerNames: [], specialOccasion: null });
  });

  it("valida igual que el wizard: vuelta después de la llegada y fecha especial dentro del viaje", () => {
    const data = editDataFromTrip(base);
    expect(validateEdit(data, base)).toBeNull();
    expect(validateEdit({ ...data, title: "  " }, base)).toMatch(/necesita un título/);
    expect(validateEdit({ ...data, endDateTime: "2027-03-01T09:00" }, base)).toMatch(/vuelta tiene que ser después/);
    expect(validateEdit({ ...data, startDateTime: "2027-03-04T10:00" }, base)).toMatch(/fecha especial quedó fuera/);
    expect(validateEdit({ ...data, expectedTravelers: 1 }, base)).toMatch(/Ya son 2/);
    expect(validateEdit({ ...data, expectedTravelers: 51 }, base)).toMatch(/cuántas personas/);
  });
});
