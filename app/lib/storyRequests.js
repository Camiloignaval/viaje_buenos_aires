// Pedido editorial de una historia: a partir de un viaje recién creado arma el
// brief (JSON + markdown legible) y el prompt completo que el admin pega en una
// IA para obtener un Story Package v1.4. Funciones puras: sin red ni Mongo.

import { storyStatusFor } from './platformTrips.js';
import { runtimeCatalogIdForTrip, runtimeStoryPackageIdForTrip } from './platformStories.js';

// Copia inline de documentacion/STORY_PROMPT_TEMPLATE.md (se inlinea para que el
// bundle serverless no dependa de archivos sueltos). storyRequests.test.js
// verifica que ambas copias sigan idénticas.
export const STORY_PROMPT_TEMPLATE = `Eres el equipo editorial de Alaia. Alaia no es una guía turística ni una app de productividad: es un libro interactivo que acompaña a personas que viven un viaje juntas. Vas a escribir la historia de este viaje como un Story Package en JSON.

# Tu entrega

Devuelve SOLO un objeto JSON válido. Sin texto antes ni después, sin comentarios, sin bloques de código markdown. Si algo no lo sabes con certeza, omite el campo: nunca lo inventes. Nunca uses null ni texto vacío: un campo opcional que no tienes simplemente no va.

# Identidad del paquete (obligatorio, exacto)

- "storyId": "{{STORY_ID}}"
- "schemaVersion": "1.4"
- El catálogo lo registrará como "{{CATALOG_ID}}" (no lo incluyas en el JSON).
- "metadata.travelDates": { "start": "{{START_DATE}}", "end": "{{END_DATE}}" } — exactamente estas fechas.
- "metadata.language": "es"
- "metadata.experienceTimezone": "{{TIMEZONE}}"
- "metadata.destination": la ciudad del viaje. "metadata.destinationCountryCode": el código ISO del país.
- "metadata.title": un título breve y editorial (ej. "Lisboa, 2027").
- "metadata.travelerNames": solo si el brief trae nombres; nunca inventes nombres.
- "metadata.accommodation": solo si el brief trae alojamiento: { "name", "neighborhood", "coordinates": { "lat", "lng" } } copiando los datos del brief (latitude → lat, longitude → lng). Omite lo que el brief no traiga.

# Estructura (Story Package v1.4)

Campos raíz obligatorios: storyId, schemaVersion, metadata, storyMood, unlockRulesDefault, chapters, baseCopy.

- "storyMood": { "primary": "<una palabra: romantic, calm, festive, curious, family...>" }
- "unlockRulesDefault": { "requiresDateReached": true, "requiresPreviousChapterCompleted": false, "localTime": "07:00" }
- "chapters": exactamente {{CHAPTER_COUNT}} capítulos, uno por día calendario, en este orden:
{{CHAPTER_DAYS}}
  Cada capítulo: { "id", "order", "title", "date", "copy": { "open", "close" }, "activities": [...], "microDiscoveries": [...], "nightNote", "planB", "suggestedMemories": [...] } y, si el día lo merece, "ourMoment" (una frase íntima para el momento de ustedes dos o del grupo).
  - El primer día considera la hora de llegada y el último la hora de regreso: no llenes horas que no existen (deja margen para llegar al hotel y para ir al aeropuerto o la estación).
  - "activities": 2 a 5 por día. Cada una: { "id" (único en TODO el paquete, ej. "act-2-1"), "title", "moment", "description", "insight", "timeWindow", "category", "location", "practical" }. Usa solo lugares reales y verificables; si dudas de que exista, no lo incluyas.
    - "moment": cuándo ocurre, en palabras (ej. "Media mañana", "Al caer la tarde").
    - "timeWindow": hora local en 24 h, "HH:MM" o "HH:MM–HH:MM" (ej. "10:30" o "13:00–14:30").
    - "category": una de "llegada", "traslado", "gastronomía", "cultura", "caminata", "mirador", "pausa", "compras", "noche".
    - "location": { "name", "googleMapsUrl", "neighborhood", "coordinates": { "lat", "lng" } }. "name" es el nombre del lugar; "googleMapsUrl" una búsqueda de Google Maps del lugar (https://www.google.com/maps/search/?api=1&query=...). Incluye "coordinates" (grados decimales con al menos 4 decimales) y "neighborhood" (el barrio) solo cuando estés seguro; si dudas, omítelos.
    - "fixedTime": true cuando la hora no se puede mover (reserva con hora, entrada con horario, función, traslado). Si la hora es flexible, omite el campo.
    - "practical": { "estimatedDuration", "howToGetThere", "reservation", "weatherNote", "experienceTip" }, todos opcionales. "howToGetThere" es breve y parte de la parada anterior (ej. "10 min a pie desde el anterior", "Tranvía 28, unos 15 min"). "reservation" es texto ("Necesaria", "Recomendada", "No suele ser necesaria").
    - "relatedPlaceId" (opcional): el id de un lugar de "placesCatalog" cuando la actividad ocurre ahí.
  - "suggestedMemories": 1 a 3 invitaciones suaves a guardar un recuerdo: { "id", "relatedActivityId" (opcional), "type": "photo" | "note", "prompt" }.
- "specialChapter" (solo si el brief trae una ocasión especial): es el epílogo del viaje, no un día más. { "id": "chapter-special", "order": {{SPECIAL_ORDER}}, "title", "kind": "epilogue", "date": "{{SPECIAL_DATE}}", "unlockRule": { "requiresDateReached": true, "requiresPreviousChapterCompleted": false }, "breaksNarrativeRules": { "hasSchedule": false, "hasMap": false, "hasItinerary": false }, "copy": { "open", "close" }, "prompts": [...] }. La ocasión en sí se vive con delicadeza dentro del capítulo de su fecha; el epílogo la recuerda después. Cada prompt tiene "id", "label" y una de estas formas, sin otros valores:
  - Elegir una foto del viaje: { "type": "retrospective", "retrospectiveSource": "memory", "sourceCategory": "photo", "selectionPrompt" }.
  - Elegir un lugar: { "type": "retrospective", "retrospectiveSource": "place", "sourceCategory": "restaurants" | "cafes", "selectionPrompt" } (solo si "placesCatalog" trae lugares de esa categoría).
  - Escribir o guardar algo nuevo: { "type": "creation", "memoryType": "note" | "photo", "creationPrompt" }.
  Nunca una calificación ni un puntaje.
- "placesCatalog" (opcional): { "restaurants": [...], "cafes": [...] } con { "id", "name", "priceLevel": "$".."$$$$", "relatedChapterId": "<capítulo donde aparece>", "location": { "name", "googleMapsUrl", "neighborhood", "coordinates" }, "recommendation" }.
- "budget": { "currency": "<código ISO de la moneda local del destino, ej. EUR>" }.
- "checklist" (opcional): [{ "id", "category", "label" }] — lo esencial para este viaje, sin alarmismo. "category" debe ser exactamente "Documentos", "Equipaje", "Apps instaladas" o "Dinero"; otras categorías no se muestran.
- "baseCopy": { "welcomeMessage", "dailyOpenTemplate", "dailyCloseTemplate", "finalLetter" }. "finalLetter" se lee cuando el viaje terminó: una carta breve que invita a recordar, sin narrar lo que pasó.

# Cada día es un recorrido

- Piensa cada día como una ruta geográfica: agrupa las actividades por barrio y ordénalas para que se encadenen sin idas y vueltas por la ciudad.
- Si el brief trae alojamiento, empieza el día cerca de él y termina cerca de él cuando sea posible.
- Deja tiempos realistas de traslado entre paradas (a pie o en transporte) y que "timeWindow" los respete.
- Si el brief dice que les gusta caminar, prefiere tramos a pie razonables (en total, unos 6 km al día como máximo) y usa transporte para los saltos largos.

# Media

Las imágenes y videos son opcionales. Si incluyes "image", "heroImage" o "introVideo", deben ser URLs remotas completas (https://...) que existan. Si no tienes una URL real, omite el campo por completo: nunca uses texto vacío, null ni rutas inventadas.

# Voz de Alaia

- Las personas están por encima de los lugares. La ciudad es el escenario; quienes viajan son la historia. Usa sus nombres si vienen en el brief.
- No inventes recuerdos. Nunca narres algo como si ya hubiera pasado ("se rieron", "fue inolvidable"): escribe invitaciones y posibilidades, no hechos.
- Sin presión ni ansiedad: nada de "imperdible", "no te lo puedes perder", "corre", contadores, metas ni porcentajes. Las recomendaciones nunca son órdenes; todo es opcional.
- Tono editorial y cálido, como un libro: frases claras, sin jerga técnica, sin listas de marketing, sin emojis.
- Habla de "tú" a cada viajero y de "ustedes" al grupo. Nunca uses "vos".
- Nada de spoilers del día siguiente dentro de un capítulo; cada día se lee en su propio día.
- Respeta el estilo, el ritmo y la forma de vivir el presupuesto que trae el brief: un ritmo lento significa menos actividades y más pausa.
- Si el viaje tiene una ocasión especial, trátala con delicadeza y sin revelar sorpresas en los primeros capítulos.

# Brief del viaje

{{BRIEF_MARKDOWN}}

## Datos estructurados

{{BRIEF_JSON}}
`;

const COMPANION_LABELS = Object.freeze({
  partner: 'En pareja',
  family: 'En familia',
  friends: 'Con amigos',
  coworkers: 'Con compañeros de trabajo',
  solo: 'Solo/a',
  other: 'Otro grupo',
});

const REASON_LABELS = Object.freeze({
  honeymoon: 'Luna de miel',
  birthday: 'Cumpleaños',
  vacation: 'Vacaciones',
  celebration: 'Celebración',
  family_reunion: 'Reencuentro familiar',
  work: 'Trabajo',
  studies: 'Estudios',
  first_time: 'Primera vez',
  anniversary: 'Aniversario',
  other: 'Otro motivo',
});

const STYLE_LABELS = Object.freeze({
  romantic: 'Romántico',
  relaxed: 'Tranquilo',
  adventurous: 'Aventurero',
  cultural: 'Cultural',
  gastronomic: 'Gastronómico',
  photographic: 'Fotográfico',
  nightlife: 'Vida nocturna',
  nature: 'Naturaleza',
  shopping: 'Compras',
});

const BUDGET_STYLE_LABELS = Object.freeze({
  carefree: 'Sin preocuparse demasiado',
  balanced: 'Con equilibrio',
  simple: 'Lo más simple posible',
  defined: 'Presupuesto definido',
});

const OCCASION_LABELS = Object.freeze({
  birthday: 'Cumpleaños',
  anniversary: 'Aniversario',
  proposal: 'Propuesta',
  other: 'Otra ocasión',
});

const PACE_LABELS = Object.freeze({
  slow: 'Lento, con pausas',
  balanced: 'Equilibrado',
  intense: 'Intenso, aprovechando cada día',
});

const ACCOMMODATION_LABELS = Object.freeze({
  hotel: 'Hotel',
  address: 'Dirección',
  neighborhood: 'Barrio',
  unknown: 'Aún sin definir',
});

function datePart(value) {
  return typeof value === 'string' ? value.slice(0, 10) : '';
}

function timePart(value) {
  return typeof value === 'string' && value.length >= 16 ? value.slice(11, 16) : '';
}

/** Lista de días calendario (YYYY-MM-DD) entre dos fechas, ambas inclusive. */
export function calendarDays(startDate, endDate) {
  const days = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return days;
  const cursor = new Date(`${startDate}T12:00:00Z`);
  const end = new Date(`${endDate}T12:00:00Z`);
  while (cursor <= end && days.length < 366) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && value !== null && value !== ''));
}

/**
 * Brief editorial del viaje. `owner` es el documento de usuario del creador
 * (displayName/email) o null. Devuelve `{ json, markdown }`.
 */
export function buildStoryBrief(trip, owner = null) {
  const tripId = String(trip._id ?? trip.id ?? '');
  const destination = trip.destination && typeof trip.destination === 'object' ? trip.destination : { cityName: String(trip.destination ?? '') };
  const startDate = datePart(trip.startDateTime);
  const endDate = datePart(trip.endDateTime);
  const days = calendarDays(startDate, endDate);

  const json = compact({
    tripId,
    catalogId: runtimeCatalogIdForTrip(tripId),
    storyPackageId: runtimeStoryPackageIdForTrip(tripId),
    title: trip.title,
    destination: compact({
      cityName: destination.cityName,
      adminName: destination.adminName,
      countryName: destination.countryName,
      countryCode: destination.countryCode,
      latitude: destination.latitude,
      longitude: destination.longitude,
      timezone: destination.timezone,
    }),
    dates: compact({
      startDateTime: trip.startDateTime,
      endDateTime: trip.endDateTime,
      startDate,
      endDate,
      arrivalTime: timePart(trip.startDateTime),
      departureTime: timePart(trip.endDateTime),
      timezone: destination.timezone,
      days,
    }),
    travelers: compact({
      expected: trip.expectedTravelers,
      names: trip.travelerNames?.length ? trip.travelerNames : undefined,
      companions: trip.travelCompanions,
      companionsLabel: COMPANION_LABELS[trip.travelCompanions],
    }),
    reason: trip.travelReason,
    reasonLabel: REASON_LABELS[trip.travelReason],
    specialOccasion: trip.specialOccasion
      ? compact({ ...trip.specialOccasion, label: OCCASION_LABELS[trip.specialOccasion.kind] })
      : undefined,
    styles: trip.travelStyle,
    styleLabels: trip.travelStyle?.map((style) => STYLE_LABELS[style] ?? style),
    pace: trip.travelPace,
    paceLabel: PACE_LABELS[trip.travelPace],
    budget: compact({
      style: trip.travelBudgetStyle,
      styleLabel: BUDGET_STYLE_LABELS[trip.travelBudgetStyle],
      amount: trip.travelBudget?.amount,
      currency: trip.travelBudget?.currency,
    }),
    accommodation: trip.accommodation,
    travelContext: trip.travelContext,
    owner: owner ? compact({ name: owner.displayName ?? owner.name, email: owner.email }) : undefined,
    storyStatus: storyStatusFor(trip),
    createdAt: trip.createdAt,
  });

  const lines = [
    `- **Viaje:** ${trip.title ?? '(sin título)'}`,
    `- **Destino:** ${[destination.cityName, destination.adminName, destination.countryName].filter(Boolean).join(', ')}`,
    `- **Fechas:** del ${startDate} (llegada ${timePart(trip.startDateTime) || '—'}) al ${endDate} (regreso ${timePart(trip.endDateTime) || '—'}), zona horaria ${destination.timezone ?? '—'}`,
    `- **Días:** ${days.length}`,
    `- **Personas:** ${trip.expectedTravelers ?? '—'}${COMPANION_LABELS[trip.travelCompanions] ? ` · ${COMPANION_LABELS[trip.travelCompanions]}` : ''}`,
  ];
  if (trip.travelerNames?.length) lines.push(`- **Nombres:** ${trip.travelerNames.join(', ')}`);
  if (trip.travelReason) lines.push(`- **Motivo:** ${REASON_LABELS[trip.travelReason] ?? trip.travelReason}`);
  if (trip.specialOccasion) {
    const occasion = trip.specialOccasion;
    lines.push(`- **Ocasión especial:** ${[OCCASION_LABELS[occasion.kind] ?? occasion.kind, occasion.date, occasion.note].filter(Boolean).join(' · ')}`);
  }
  if (trip.travelStyle?.length) lines.push(`- **Estilo:** ${trip.travelStyle.map((style) => STYLE_LABELS[style] ?? style).join(', ')}`);
  if (trip.travelPace) lines.push(`- **Ritmo:** ${PACE_LABELS[trip.travelPace] ?? trip.travelPace}`);
  if (trip.travelBudgetStyle) {
    const amount = trip.travelBudget ? ` · ${trip.travelBudget.amount} ${trip.travelBudget.currency}` : '';
    lines.push(`- **Presupuesto:** ${BUDGET_STYLE_LABELS[trip.travelBudgetStyle] ?? trip.travelBudgetStyle}${amount}`);
  }
  if (trip.accommodation) {
    const stay = trip.accommodation;
    const coordinates = Number.isFinite(stay.latitude) && Number.isFinite(stay.longitude) ? `${stay.latitude}, ${stay.longitude}` : '';
    lines.push(`- **Alojamiento:** ${[ACCOMMODATION_LABELS[stay.type] ?? stay.type, stay.name, stay.address, stay.neighborhood, coordinates].filter(Boolean).join(' · ')}`);
  }
  if (trip.travelContext) lines.push(`- **Contexto del viajero:** ${trip.travelContext}`);
  if (owner) lines.push(`- **Creado por:** ${[owner.displayName ?? owner.name, owner.email].filter(Boolean).join(' · ')}`);
  lines.push(`- **Trip ID:** ${tripId}`);

  return { json, markdown: lines.join('\n') };
}

function fill(template, values) {
  return template.replace(/\{\{([A-Z_]+)\}\}/g, (match, key) => (key in values ? String(values[key]) : match));
}

/** Día calendario siguiente (YYYY-MM-DD) o '' si la fecha no es válida. */
export function nextCalendarDay(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return '';
  const cursor = new Date(`${date}T12:00:00Z`);
  cursor.setUTCDate(cursor.getUTCDate() + 1);
  return cursor.toISOString().slice(0, 10);
}

/** Prompt completo (español) para pedirle a una IA el Story Package del viaje. */
export function buildStoryPrompt(brief) {
  const { json, markdown } = brief;
  const days = json.dates?.days ?? [];
  const chapterDays = days.map((day, index) => `  - "chapter-${index + 1}", order ${index + 1}, date "${day}"`).join('\n');
  return fill(STORY_PROMPT_TEMPLATE, {
    STORY_ID: json.storyPackageId,
    CATALOG_ID: json.catalogId,
    START_DATE: json.dates?.startDate ?? '',
    END_DATE: json.dates?.endDate ?? '',
    TIMEZONE: json.dates?.timezone ?? json.destination?.timezone ?? '',
    CHAPTER_COUNT: days.length,
    CHAPTER_DAYS: chapterDays,
    SPECIAL_ORDER: days.length + 1,
    // El epílogo se abre el día siguiente al regreso: la ocasión (siempre dentro
    // del viaje) se vive en el capítulo de su fecha, no en un capítulo paralelo.
    SPECIAL_DATE: nextCalendarDay(json.dates?.endDate),
    BRIEF_MARKDOWN: markdown,
    BRIEF_JSON: JSON.stringify(json, null, 2),
  });
}
