// Acompañamiento por push: decide, para un viaje y una persona, si HOY (en la
// zona horaria del destino) corresponde un mensaje y cuál. Puro y sin I/O; el
// envío vive en `runCompanionDispatch` (platformPush) y la llamada en
// `/api/cron/companion`.
//
// Constitución, Art. 3 y 5: pocos mensajes, tranquilos, opt-in, sin rachas,
// contadores ni urgencia. Como máximo uno por día, solo dentro de una ventana
// diurna local, y nada después del regreso salvo UN aviso al día siguiente.
const EVENT_TYPES = Object.freeze({
  BEFORE_TRIP: 'before-trip',
  START: 'start',
  DAY: 'day',
  LAST_DAY: 'last-day',
  RETURNED: 'returned',
});

// Ventana local de envío [desde, hasta). Arranca con el desbloqueo editorial
// del capítulo del día (`localTime` 07:00) y nunca entra en la noche. Con un
// cron horario el mensaje sale en la primera corrida desde las 07:00; con un
// cron diario sale cuando esa corrida cae dentro de la ventana del destino.
export const SEND_WINDOW = Object.freeze({ fromHour: 7, untilHour: 22 });

export const COMPANION_TITLE = 'Alaia';

// Texto neutral para la pantalla bloqueada: sin nombres, fechas ni lugares.
const COPY = Object.freeze({
  [EVENT_TYPES.BEFORE_TRIP]: 'Mañana empieza una historia nueva. No hace falta preparar nada más.',
  [EVENT_TYPES.START]: 'Hoy empieza el viaje. Alaia los acompaña, sin apuro.',
  [EVENT_TYPES.DAY]: 'Hay una página nueva para hoy. Pueden leerla cuando quieran.',
  [EVENT_TYPES.LAST_DAY]: 'Hoy es el último día del viaje. Que lo vivan con calma.',
  [EVENT_TYPES.RETURNED]: 'El libro de su viaje quedó abierto. Pueden volver a él cuando quieran.',
});

// "2026-07-18T09:00" (sin offset) es pared horaria del destino: su día calendario
// es el literal. Parsearlo con `new Date()` lo leería en la zona del SERVIDOR y lo
// correría de día al formatearlo en otra zona.
const LOCAL_LITERAL = /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/;

function localDate(value, timeZone) {
  if (typeof value === 'string') {
    const literal = LOCAL_LITERAL.exec(value.trim());
    if (literal) return literal[1];
  }
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}

export function localHour(now, timeZone) {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(now));
  return Number(hour);
}

export function isWithinSendWindow(now, timeZone) {
  try {
    const hour = localHour(now, timeZone);
    return hour >= SEND_WINDOW.fromHour && hour < SEND_WINDOW.untilHour;
  } catch {
    return false; // zona horaria inválida: mejor callar que avisar a deshora
  }
}

function shiftDate(date, amount) {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

function eventFor({ today, start, end, preferences, hasStory }) {
  if (today === shiftDate(start, -1)) return preferences.beforeTrip ? EVENT_TYPES.BEFORE_TRIP : null;
  if (today === start) return preferences.duringTrip ? EVENT_TYPES.START : null;
  if (today === end) return preferences.duringTrip ? EVENT_TYPES.LAST_DAY : null;
  // Días intermedios: solo si hay una historia con páginas que leer.
  if (today > start && today < end) return preferences.duringTrip && hasStory ? EVENT_TYPES.DAY : null;
  // Después del regreso, un único aviso al día siguiente. Nada más.
  if (today === shiftDate(end, 1)) return preferences.afterTrip ? EVENT_TYPES.RETURNED : null;
  return null;
}

export function companionEventForTrip({ trip, preferences, now = new Date(), timeZone = trip?.destination?.timezone }) {
  if (!trip?.id || !trip.startDateTime || !trip.endDateTime || !preferences?.enabled || !timeZone) return null;
  // Un viaje archivado ya no acompaña a nadie.
  if (trip.status === 'archived') return null;
  const today = localDate(now, timeZone);
  const start = localDate(trip.startDateTime, timeZone);
  const end = localDate(trip.endDateTime, timeZone);
  const type = eventFor({ today, start, end, preferences, hasStory: Boolean(trip.baseStoryId) });
  if (!type) return null;
  return { key: `${trip.id}:${type}:${today}`, type, title: COMPANION_TITLE, body: COPY[type], path: `/trips/${trip.id}`, date: today };
}

export function selectCompanionEvents({ trips = [], preferences, now, timeZone, sentKeys = new Set() }) {
  return trips.map((trip) => companionEventForTrip({ trip, preferences, now, timeZone })).filter((event) => event && !sentKeys.has(event.key));
}

export { EVENT_TYPES };
