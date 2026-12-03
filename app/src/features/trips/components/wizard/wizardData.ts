import type { CountryOption } from "@/components/inputs/CountryCombobox";
import type { CityOption, TripAccommodation } from "../../types";
import type {
  CreateTripInput,
  CreateTripSpecialOccasion,
  CreateTripSpecialOccasionKind,
  CreateTripTravelPace,
} from "../../api/tripsApi";
import {
  MAX_EXPECTED_TRAVELERS,
  MAX_TRAVELER_NAMES,
  SPECIAL_OCCASION_NOTE_MAX_LENGTH,
  TRAVELER_NAME_MAX_LENGTH,
} from "../../data/travelOptions";
import { addCalendarDays } from "./datePickerUtils";

export interface WizardSpecialOccasion {
  kind: CreateTripSpecialOccasionKind | null;
  /** YYYY-MM-DD o "" si no eligieron un día preciso. */
  date: string;
  note: string;
}

export interface WizardData {
  title: string;
  country: CountryOption | null;
  city: CityOption | null;
  startDateTime: string;
  endDateTime: string;
  accommodation: TripAccommodation | null;
  travelCompanions: string | null;
  expectedTravelers: number | null;
  travelReason: string | null;
  travelStyle: string[];
  travelBudgetStyle: string | null;
  budgetAmount: number | null;
  budgetCurrency: string;
  travelContext: string;
  // Opcionales para la historia: nunca bloquean avanzar.
  travelerNames: string[];
  specialOccasion: WizardSpecialOccasion;
  travelPace: CreateTripTravelPace | null;
}

export const EMPTY_SPECIAL_OCCASION: WizardSpecialOccasion = { kind: null, date: "", note: "" };

export const INITIAL_WIZARD_DATA: WizardData = {
  title: "",
  country: null,
  city: null,
  startDateTime: "",
  endDateTime: "",
  accommodation: null,
  travelCompanions: null,
  expectedTravelers: null,
  travelReason: null,
  travelStyle: [],
  travelBudgetStyle: null,
  budgetAmount: null,
  budgetCurrency: "",
  travelContext: "",
  travelerNames: [],
  specialOccasion: EMPTY_SPECIAL_OCCASION,
  travelPace: null,
};

export const WIZARD_STEPS = [
  "title",
  "country",
  "city",
  "arrival",
  "departure",
  "accommodation",
  "companions",
  "travelers",
  "names",
  "reason",
  "occasion",
  "style",
  "pace",
  "budgetStyle",
  "budgetAmount",
  "context",
  "summary",
] as const;

export type WizardStep = (typeof WIZARD_STEPS)[number];

// Compañías que ya dicen cuántas personas son: "Mi pareja" son dos y "Solo
// yo" es una — preguntar "¿cuántas personas?" después sería redundante.
const FIXED_TRAVELERS_BY_COMPANIONS: Record<string, number> = {
  partner: 2,
  solo: 1,
};

// Para grupos, una sugerencia editable (nunca impuesta) en el paso siguiente.
const SUGGESTED_TRAVELERS_BY_COMPANIONS: Record<string, number> = {
  family: 3,
  friends: 3,
  coworkers: 3,
  other: 3,
};

export function hasFixedTravelers(companions: string | null): boolean {
  return companions != null && companions in FIXED_TRAVELERS_BY_COMPANIONS;
}

/**
 * Cambios a aplicar al elegir compañía. Pareja/solo fijan la cantidad; para
 * grupos se propone un número solo si todavía no había uno elegido a mano
 * (o si venía fijado por pareja/solo), para no pisar lo que ya escribieron.
 */
export function companionsPatch(data: WizardData, companions: string): Partial<WizardData> {
  const fixed = FIXED_TRAVELERS_BY_COMPANIONS[companions];
  if (fixed != null) return { travelCompanions: companions, expectedTravelers: fixed };

  const keepCurrent = data.expectedTravelers != null && !hasFixedTravelers(data.travelCompanions);
  return {
    travelCompanions: companions,
    expectedTravelers: keepCurrent ? data.expectedTravelers : (SUGGESTED_TRAVELERS_BY_COMPANIONS[companions] ?? null),
  };
}

export function isValidTravelersCount(value: number | null | undefined): value is number {
  return value != null && Number.isInteger(value) && value >= 1 && value <= MAX_EXPECTED_TRAVELERS;
}

/** Cuántos nombres pedir: uno por persona, con tope de 8. */
export function travelerNameSlots(data: Pick<WizardData, "expectedTravelers">): number {
  const count = isValidTravelersCount(data.expectedTravelers) ? data.expectedTravelers : 0;
  return Math.min(count, MAX_TRAVELER_NAMES);
}

/** Nombres listos para enviar: recortados, sin vacíos y nunca más que personas. */
export function cleanTravelerNames(data: Pick<WizardData, "expectedTravelers" | "travelerNames">): string[] {
  return (data.travelerNames ?? [])
    .slice(0, travelerNameSlots(data))
    .map((name) => name.trim().slice(0, TRAVELER_NAME_MAX_LENGTH))
    .filter((name) => name.length > 0);
}

/** Días calendario del viaje (YYYY-MM-DD), de la llegada a la vuelta. */
export function tripCalendarDays(startDateTime: string, endDateTime: string): string[] {
  const first = startDateTime.slice(0, 10);
  const last = endDateTime.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(first) || !/^\d{4}-\d{2}-\d{2}$/.test(last) || last < first) return [];
  const days: string[] = [];
  for (let day = first; day <= last && days.length < 400; day = addCalendarDays(day, 1)) days.push(day);
  return days;
}

export function isDateWithinTrip(date: string, startDateTime: string, endDateTime: string): boolean {
  return date >= startDateTime.slice(0, 10) && date <= endDateTime.slice(0, 10);
}

/** La fecha especial, solo si eligieron un tipo; nota recortada y fecha opcional. */
export function buildSpecialOccasion(occasion: WizardSpecialOccasion | undefined): CreateTripSpecialOccasion | null {
  if (!occasion?.kind) return null;
  const note = occasion.note.trim().slice(0, SPECIAL_OCCASION_NOTE_MAX_LENGTH);
  return {
    kind: occasion.kind,
    ...(occasion.date ? { date: occasion.date } : {}),
    ...(note ? { note } : {}),
  };
}

// "budgetAmount" solo existe cuando eligieron "definir un presupuesto" en el
// paso anterior — nunca se muestra ni se exige para los otros tres estilos.
// "travelers" se salta cuando la compañía ya define la cantidad, y "names"
// cuando viajan solos (Alaia ya sabe cómo llamarte).
export function isStepApplicable(step: WizardStep, data: WizardData): boolean {
  if (step === "budgetAmount") return data.travelBudgetStyle === "defined";
  if (step === "travelers") return !hasFixedTravelers(data.travelCompanions);
  if (step === "names") return data.travelCompanions !== "solo" && travelerNameSlots(data) > 0;
  return true;
}

export function nextStepIndex(fromIndex: number, data: WizardData): number {
  let index = Math.min(fromIndex + 1, WIZARD_STEPS.length - 1);
  while (index < WIZARD_STEPS.length - 1 && !isStepApplicable(WIZARD_STEPS[index], data)) {
    index += 1;
  }
  return index;
}

export function previousStepIndex(fromIndex: number, data: WizardData): number {
  let index = Math.max(fromIndex - 1, 0);
  while (index > 0 && !isStepApplicable(WIZARD_STEPS[index], data)) {
    index -= 1;
  }
  return index;
}

// Qué campos exige cada paso para poder avanzar. Alojamiento, nombres, fecha
// especial, ritmo y contexto son opcionales; el perfil narrativo base
// (compañía, personas, motivo, estilo, forma de vivir el viaje) es obligatorio.
export function canAdvanceFrom(step: WizardStep, data: WizardData): boolean {
  switch (step) {
    case "title":
      return data.title.trim().length > 0;
    case "country":
      return data.country !== null;
    case "city":
      return data.city !== null;
    case "arrival":
      return data.startDateTime.trim().length > 0;
    case "departure":
      return data.endDateTime.trim().length > 0 && data.endDateTime > data.startDateTime;
    case "accommodation":
      return true;
    case "companions":
      return data.travelCompanions !== null;
    case "travelers":
      return isValidTravelersCount(data.expectedTravelers);
    case "names":
      return true;
    case "reason":
      return data.travelReason !== null;
    case "occasion": {
      const occasion = data.specialOccasion ?? EMPTY_SPECIAL_OCCASION;
      if (!occasion.kind) return true;
      return (
        occasion.note.trim().length <= SPECIAL_OCCASION_NOTE_MAX_LENGTH &&
        (!occasion.date || isDateWithinTrip(occasion.date, data.startDateTime, data.endDateTime))
      );
    }
    case "style":
      return data.travelStyle.length > 0;
    case "pace":
      return true;
    case "budgetStyle":
      return data.travelBudgetStyle !== null;
    case "budgetAmount":
      return (
        data.travelBudgetStyle !== "defined" ||
        (data.budgetAmount != null && data.budgetAmount > 0 && data.budgetCurrency.trim().length > 0)
      );
    case "context":
      return true;
    case "summary":
      return false;
    default:
      return false;
  }
}

export function buildCreateTripInput(data: WizardData): CreateTripInput {
  if (!data.country || !data.city) {
    throw new Error("Faltan datos del destino.");
  }
  if (!data.travelCompanions || !data.expectedTravelers || !data.travelReason || data.travelStyle.length === 0 || !data.travelBudgetStyle) {
    throw new Error("Falta completar el perfil de este viaje.");
  }

  const travelerNames = cleanTravelerNames(data);
  const specialOccasion = buildSpecialOccasion(data.specialOccasion);

  return {
    title: data.title.trim(),
    destination: {
      countryCode: data.city.countryCode,
      countryName: data.city.countryName || data.country.name,
      cityId: data.city.id,
      cityName: data.city.name,
      ...(data.city.adminName ? { adminName: data.city.adminName } : {}),
      latitude: data.city.latitude,
      longitude: data.city.longitude,
      timezone: data.city.timezone,
    },
    startDateTime: data.startDateTime,
    endDateTime: data.endDateTime,
    travelCompanions: data.travelCompanions,
    expectedTravelers: data.expectedTravelers,
    travelReason: data.travelReason,
    travelStyle: data.travelStyle,
    travelBudgetStyle: data.travelBudgetStyle,
    ...(data.accommodation ? { accommodation: data.accommodation } : {}),
    ...(data.travelContext.trim() ? { travelContext: data.travelContext.trim() } : {}),
    ...(data.travelBudgetStyle === "defined" && data.budgetAmount != null && data.budgetCurrency
      ? { travelBudget: { amount: data.budgetAmount, currency: data.budgetCurrency, style: "defined" } }
      : {}),
    // Campos opcionales para la historia: solo viajan si se completaron.
    ...(travelerNames.length > 0 ? { travelerNames } : {}),
    ...(specialOccasion ? { specialOccasion } : {}),
    ...(data.travelPace ? { travelPace: data.travelPace } : {}),
  };
}
