import { Link } from "react-router-dom";
import type { Trip } from "../types";
import { toRoman } from "../lib/toRoman";
import { tripHomeUrl } from "../lib/tripUrl";
import { formatDestination } from "../lib/formatDestination";
import {
  safeTripTemporalState,
  describeTripTemporalState,
  type TripTemporalState,
} from "../lib/countdown";
import { coverDateLine } from "../lib/coverDetails";

// "Faltan 8 días" / "Mañana comienza esta historia" / "Día 2 de 4" / etc. —
// solo para viajes con el modelo de fechas nuevo (legacy sin startDateTime/
// endDateTime, o con destination como string plano, simplemente no muestran
// nada acá — no hay forma de calcularlo sin timezone del destino). Usa la
// variante "safe": un dato corrupto o mal migrado nunca debe romper el
// render de toda la lista, solo omitir el countdown de esa fila.
function temporalStateOf(trip: Trip, now: Date): TripTemporalState | null {
  if (!trip.startDateTime || !trip.endDateTime || typeof trip.destination !== "object") return null;
  return safeTripTemporalState(now, trip.startDateTime, trip.endDateTime, trip.destination.timezone);
}

/** El viaje ya terminó (en el calendario del destino): se presenta como un libro. */
export function isTripFinished(trip: Trip, now: Date): boolean {
  return isFinishedTemporalState(temporalStateOf(trip, now));
}

export function isFinishedTemporalState(state: TripTemporalState | null): boolean {
  return state?.kind === "just-finished" || state?.kind === "memory";
}

// Cada viaje es un capítulo del índice: una pila centrada —numeral romano en
// cursiva, título, destino como promesa breve—, sin caja ni separador ni
// "Entrar →". Mismo registro que .chapter-index de Experience.
//
// `featured` distingue la historia activa cuando aparece en "Mis viajes": en vez
// del numeral lleva un antetítulo ("Tu historia") y una discreta invitación a
// abrir ("Abrir el viaje →"). Es el UMBRAL hacia la Portada (/trips/:id), no la
// Portada en sí: mantenerlo en registro de capítulo —no una tarjeta— es lo que
// evita la sensación de dos portadas casi iguales.
export function TripEntry({
  trip,
  index,
  now,
  featured = false,
}: {
  trip: Trip;
  index: number;
  now: Date;
  featured?: boolean;
}) {
  const state = temporalStateOf(trip, now);
  const status = state ? describeTripTemporalState(state) : null;
  // Un viaje terminado es un libro: lleva sus fechas y se abre para leerlo.
  const finished = isFinishedTemporalState(state);
  const dates = finished ? coverDateLine(trip.startDateTime, trip.endDateTime) : null;
  const itemClass = [
    "trip-index-item",
    featured ? "trip-index-item--featured" : "",
    finished ? "trip-index-item--book" : "",
  ].filter(Boolean).join(" ");
  const entryClass = [
    "trip-entry",
    featured ? "trip-entry--featured" : "",
    finished ? "trip-entry--book" : "",
  ].filter(Boolean).join(" ");

  return (
    <li className={itemClass}>
      <Link className={entryClass} to={tripHomeUrl(trip.id)}>
        {featured ? (
          <span className="trip-entry-kicker">{finished ? "Su libro" : "Tu historia"}</span>
        ) : (
          <span className="trip-entry-number" aria-hidden="true">
            {toRoman(index + 1)}
          </span>
        )}
        <span className="trip-entry-text">
          <span className="trip-entry-title">{trip.title}</span>
          <span className="trip-entry-status">{formatDestination(trip.destination)}</span>
          {dates && <span className="trip-entry-countdown trip-entry-dates">{dates}</span>}
          {status && <span className="trip-entry-countdown">{status}</span>}
        </span>
        {featured && (
          <span className="trip-entry-open" aria-hidden="true">
            {finished ? "Abrir el libro →" : "Abrir el viaje →"}
          </span>
        )}
      </Link>
    </li>
  );
}
