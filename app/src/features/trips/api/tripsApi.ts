import { platformRequest } from "@/services/platformClient";
import type { Trip, TravelBudget, TripAccommodation, TripDestination } from "../types";

export interface CreateTripInput {
  title: string;
  destination: TripDestination;
  startDateTime: string;
  endDateTime: string;
  travelCompanions: string;
  expectedTravelers: number;
  travelReason: string;
  travelStyle: string[];
  travelBudgetStyle: string;
  /** Solo herramientas editoriales/bootstrap; el wizard normal no autoasigna Story. */
  baseStoryId?: string | null;
  accommodation?: TripAccommodation;
  travelContext?: string;
  travelBudget?: TravelBudget;
  /** Opcional: nombres de quienes viajan (máx. 8, ≤40 caracteres c/u). */
  travelerNames?: string[];
  /** Opcional: una fecha especial dentro del viaje. */
  specialOccasion?: CreateTripSpecialOccasion;
  /** Opcional: ritmo con el que quieren vivir los días. */
  travelPace?: CreateTripTravelPace;
}

export type CreateTripSpecialOccasionKind = "birthday" | "anniversary" | "proposal" | "other";
export type CreateTripTravelPace = "slow" | "balanced" | "intense";

export interface CreateTripSpecialOccasion {
  kind: CreateTripSpecialOccasionKind;
  /** YYYY-MM-DD, dentro de las fechas del viaje. */
  date?: string;
  /** ≤140 caracteres. */
  note?: string;
}

/** Viajes del usuario autenticado, ya ordenados por updatedAt desc en el server. */
export function listTrips() {
  return platformRequest<{ trips: Trip[] }>("/api/trips");
}

/** Crea un viaje con el modelo estructurado (título, destino, fechas, alojamiento opcional, contexto opcional). */
export function createTrip(input: CreateTripInput) {
  return platformRequest<{ trip: Trip }>("/api/trips", {
    method: "POST",
    body: input,
  });
}

/**
 * Lo que un owner puede editar después de crear el viaje (ver normalizeTripPatch
 * en lib/platformTrips.js). Sin destino ni historia. `null`, `[]` o `""` en un
 * opcional lo quita.
 */
export interface UpdateTripInput {
  title?: string;
  startDateTime?: string;
  endDateTime?: string;
  expectedTravelers?: number;
  travelerNames?: string[];
  specialOccasion?: CreateTripSpecialOccasion | null;
  travelPace?: CreateTripTravelPace | null;
  travelContext?: string;
  accommodation?: TripAccommodation | null;
}

/** Edita un viaje (solo owners; el server responde 403 a los demás). */
export function updateTrip(tripId: string, input: UpdateTripInput) {
  return platformRequest<{ trip: Trip }>(`/api/trips/${encodeURIComponent(tripId)}`, {
    method: "PATCH",
    body: input,
  });
}

/** Detalle de un viaje. 403 si no existe o no eres miembro (indistinguibles desde el cliente). */
export function getTrip(tripId: string) {
  return platformRequest<{ trip: Trip }>(
    `/api/trips/${encodeURIComponent(tripId)}`,
  );
}
