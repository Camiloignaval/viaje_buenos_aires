import type { TripAccommodation, Trip } from "../../types";
import type { CreateTripTravelPace, UpdateTripInput } from "../../api/tripsApi";
import {
  EMPTY_SPECIAL_OCCASION,
  buildSpecialOccasion,
  cleanTravelerNames,
  hasFixedTravelers,
  isDateWithinTrip,
  isValidTravelersCount,
  type WizardSpecialOccasion,
} from "../wizard/wizardData";

const TRAVEL_CONTEXT_MAX_LENGTH = 500;

// Lo que un owner puede cambiar después de crear el viaje. El destino no está:
// otro destino es otro viaje. La historia (baseStoryId) la asigna el equipo.
export interface EditTripData {
  title: string;
  startDateTime: string;
  endDateTime: string;
  expectedTravelers: number | null;
  travelerNames: string[];
  specialOccasion: WizardSpecialOccasion;
  travelPace: CreateTripTravelPace | null;
  travelContext: string;
  accommodation: TripAccommodation | null;
}

export const EDIT_STEPS = [
  "title",
  "arrival",
  "departure",
  "travelers",
  "names",
  "occasion",
  "pace",
  "context",
  "accommodation",
] as const;

export type EditStep = (typeof EDIT_STEPS)[number];

export function tripEditUrl(tripId: string): string {
  return `/trips/${encodeURIComponent(tripId)}/editar`;
}

export function membersCount(trip: Trip): number {
  return Math.max(1, trip.members?.length ?? 1);
}

export function editDataFromTrip(trip: Trip): EditTripData {
  return {
    title: trip.title ?? "",
    startDateTime: trip.startDateTime ?? "",
    endDateTime: trip.endDateTime ?? "",
    expectedTravelers: trip.expectedTravelers ?? membersCount(trip),
    travelerNames: trip.travelerNames ?? [],
    specialOccasion: trip.specialOccasion
      ? { kind: trip.specialOccasion.kind, date: trip.specialOccasion.date ?? "", note: trip.specialOccasion.note ?? "" }
      : EMPTY_SPECIAL_OCCASION,
    travelPace: trip.travelPace ?? null,
    travelContext: trip.travelContext ?? "",
    accommodation: trip.accommodation ?? null,
  };
}

/** Pasos que tienen sentido para este viaje (pareja/solo ya fijan cuántos son). */
export function isEditStepApplicable(step: EditStep, trip: Trip): boolean {
  if (step === "travelers") return !hasFixedTravelers(trip.travelCompanions ?? null);
  if (step === "names") return trip.travelCompanions !== "solo";
  return true;
}

// Mismas reglas que el wizard (y que el server): título, vuelta después de la
// llegada, fecha especial dentro de las nuevas fechas y nunca menos personas
// que quienes ya están en el viaje. Mensajes tranquilos, nunca culpan.
export function validateEdit(data: EditTripData, trip: Trip): string | null {
  if (!data.title.trim()) return "El viaje necesita un título.";
  if (!data.startDateTime || !data.endDateTime) return "Falta la fecha de llegada o de regreso.";
  if (data.endDateTime <= data.startDateTime) return "La vuelta tiene que ser después de la llegada.";
  const occasion = data.specialOccasion ?? EMPTY_SPECIAL_OCCASION;
  if (occasion.kind && occasion.date && !isDateWithinTrip(occasion.date, data.startDateTime, data.endDateTime)) {
    return "La fecha especial quedó fuera de las nuevas fechas. Ajústenla o quítenla.";
  }
  if (isEditStepApplicable("travelers", trip)) {
    if (!isValidTravelersCount(data.expectedTravelers)) return "Revisemos cuántas personas viajan.";
    const members = membersCount(trip);
    if (data.expectedTravelers < members) {
      return `Ya son ${members} en este viaje: la cantidad de personas no puede ser menor.`;
    }
  }
  if (data.travelContext.trim().length > TRAVEL_CONTEXT_MAX_LENGTH) {
    return `El contexto puede tener como máximo ${TRAVEL_CONTEXT_MAX_LENGTH} caracteres.`;
  }
  return null;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/**
 * Solo lo que cambió. Los opcionales que se vaciaron viajan como `null` / `[]`
 * / `""` para que el server los quite.
 */
export function buildTripPatch(data: EditTripData, trip: Trip): UpdateTripInput {
  const original = editDataFromTrip(trip);
  const patch: UpdateTripInput = {};

  if (data.title.trim() !== original.title.trim()) patch.title = data.title.trim();
  if (data.startDateTime !== original.startDateTime) patch.startDateTime = data.startDateTime;
  if (data.endDateTime !== original.endDateTime) patch.endDateTime = data.endDateTime;

  if (isEditStepApplicable("travelers", trip) && data.expectedTravelers !== original.expectedTravelers && data.expectedTravelers != null) {
    patch.expectedTravelers = data.expectedTravelers;
  }
  const names = cleanTravelerNames(data);
  if (isEditStepApplicable("names", trip) && !same(names, cleanTravelerNames(original))) patch.travelerNames = names;

  const occasion = buildSpecialOccasion(data.specialOccasion);
  if (!same(occasion, buildSpecialOccasion(original.specialOccasion))) patch.specialOccasion = occasion;

  if (data.travelPace !== original.travelPace) patch.travelPace = data.travelPace;
  if (data.travelContext.trim() !== original.travelContext.trim()) patch.travelContext = data.travelContext.trim();
  if (!same(data.accommodation, original.accommodation)) patch.accommodation = data.accommodation;

  return patch;
}

export function datesChanged(patch: UpdateTripInput): boolean {
  return "startDateTime" in patch || "endDateTime" in patch;
}
