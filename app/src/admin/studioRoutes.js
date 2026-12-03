// Alaia Studio — "Revisar recorridos". Con el JSON ya validado: busca las
// coordenadas que faltan (GET /api/admin/geocode, espaciado ≥ 1,1 s por
// Nominatim), las escribe en el JSON y muestra por día los km actuales frente
// al orden sugerido, con "Aplicar orden sugerido". La lógica pura está separada
// del DOM para testearla en node.
import { loadStoryPackage, StoryPackageValidationError } from '../story/storyPackage/storyPackage.js';
import {
  activityCoordinates,
  analyzeStoryRoutes,
  applyDayOrder,
  normalizeCoordinates,
  placesIndex,
} from '../story/route/routePlanner.js';
import { StudioApiError, adminRequest, getTripBrief } from './studioApi.js';

export const GEOCODE_SPACING_MS = 1100;

export function geocodePlace({ q, city, country }, options) {
  const params = new URLSearchParams({ q });
  if (city) params.set('city', city);
  if (country) params.set('country', country);
  return adminRequest(`/api/admin/geocode?${params.toString()}`, options);
}

/** Actividades sin coordenadas (ni propias ni de su Place) con el texto a buscar. */
export function activitiesMissingCoordinates(storyPackage) {
  const places = placesIndex(storyPackage);
  const missing = [];
  for (const chapter of storyPackage?.chapters ?? []) {
    for (const activity of chapter.activities ?? []) {
      if (activityCoordinates(activity, places)) continue;
      const place = activity.relatedPlaceId ? places.get(activity.relatedPlaceId) : null;
      const query = activity.location?.name ?? place?.location?.name ?? place?.name ?? activity.title;
      if (query) missing.push({ chapterId: chapter.id, activityId: activity.id, query });
    }
  }
  return missing;
}

function round(value) {
  return Math.round(value * 1e6) / 1e6;
}

/** Copia del paquete con `location.coordinates` escritas en las actividades indicadas. */
export function withActivityCoordinates(storyPackage, found) {
  const byActivity = new Map(found.map((entry) => [entry.activityId, entry]));
  return {
    ...storyPackage,
    chapters: storyPackage.chapters.map((chapter) => ({
      ...chapter,
      ...(Array.isArray(chapter.activities)
        ? {
            activities: chapter.activities.map((activity) => {
              const hit = byActivity.get(activity.id);
              if (!hit) return activity;
              const location = { ...(activity.location ?? {}) };
              if (!location.name) location.name = hit.query;
              location.coordinates = { lat: round(hit.coordinates.lat), lng: round(hit.coordinates.lng) };
              if (hit.neighborhood && !location.neighborhood) location.neighborhood = hit.neighborhood;
              return { ...activity, location };
            }),
          }
        : {}),
    })),
  };
}

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Geocodifica en serie las actividades sin coordenadas, espaciando las llamadas.
 * Devuelve `{ storyPackage, found, notFound }`; un fallo puntual no corta el resto.
 */
export async function geocodeMissingCoordinates(storyPackage, {
  geocode,
  city,
  country,
  spacingMs = GEOCODE_SPACING_MS,
  sleep = defaultSleep,
  onProgress = () => {},
} = {}) {
  const pending = activitiesMissingCoordinates(storyPackage);
  const found = [];
  const notFound = [];
  for (const [index, entry] of pending.entries()) {
    if (index > 0) await sleep(spacingMs);
    onProgress({ done: index, total: pending.length, current: entry.query });
    try {
      const { result } = await geocode({ q: entry.query, city, country });
      const coordinates = normalizeCoordinates(result?.coordinates);
      if (coordinates) found.push({ ...entry, coordinates, neighborhood: result.neighborhood });
      else notFound.push(entry);
    } catch (error) {
      notFound.push({ ...entry, error: error?.message ?? 'error' });
    }
  }
  onProgress({ done: pending.length, total: pending.length, current: null });
  return { storyPackage: found.length ? withActivityCoordinates(storyPackage, found) : storyPackage, found, notFound };
}

/** Punto de partida: alojamiento del brief, si no el de la historia, si no el centro de la ciudad. */
export function startPointFromBrief(briefJson, storyPackage) {
  const stay = briefJson?.accommodation;
  return (
    normalizeCoordinates({ lat: stay?.latitude, lng: stay?.longitude }) ??
    normalizeCoordinates(storyPackage?.metadata?.accommodation?.coordinates) ??
    normalizeCoordinates({ lat: briefJson?.destination?.latitude, lng: briefJson?.destination?.longitude })
  );
}

/** Aplica el orden sugerido a un capítulo y devuelve un paquete nuevo. */
export function applySuggestedOrder(storyPackage, chapterId, order) {
  return {
    ...storyPackage,
    chapters: storyPackage.chapters.map((chapter) => (chapter.id === chapterId ? applyDayOrder(chapter, order) : chapter)),
  };
}

function titlesFor(chapter, order) {
  const byId = new Map((chapter.activities ?? []).map((activity) => [activity.id, activity.title]));
  return order.map((id) => byId.get(id) ?? id);
}

// --- DOM ---------------------------------------------------------------------

function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

/**
 * Monta el panel dentro de `root`. `getToken`/`getTripId` leen los campos del
 * panel de publicación; `jsonInput` es el textarea del Story Package.
 */
export function mountStudioRoutes({ root, jsonInput, getToken, getTripId, fetchImpl }) {
  if (!root || !jsonInput) return;
  const button = element('button', { type: 'button', textContent: 'Revisar recorridos' });
  const status = element('p', { className: 'success' });
  const error = element('p', { className: 'error' });
  const report = element('div');
  root.replaceChildren(
    element('legend', { textContent: 'Recorridos del día' }),
    element('p', {
      className: 'hint',
      textContent: 'Busca las coordenadas que falten (una por segundo), las escribe en el JSON y compara los km de cada día con un orden sugerido.',
    }),
    element('p', {}, [button]),
    status,
    error,
    report,
  );

  const options = () => ({ token: getToken?.() ?? '', ...(fetchImpl ? { fetchImpl } : {}) });

  function readPackage() {
    try {
      return loadStoryPackage(JSON.parse(jsonInput.value));
    } catch (problem) {
      if (problem instanceof SyntaxError || problem instanceof StoryPackageValidationError) return null;
      throw problem;
    }
  }

  function writePackage(storyPackage) {
    jsonInput.value = `${JSON.stringify(storyPackage, null, 2)}\n`;
  }

  function renderReport(storyPackage, start) {
    const reports = analyzeStoryRoutes(storyPackage, { start });
    const chapters = new Map(storyPackage.chapters.map((chapter) => [chapter.id, chapter]));
    report.replaceChildren(
      ...reports.map((entry) => {
        const chapter = chapters.get(entry.chapterId);
        const lines = [
          element('strong', { textContent: `${entry.title}${entry.date ? ` · ${entry.date}` : ''}` }),
          element('p', {
            textContent: `Ahora: ${entry.beforeKm} km · Sugerido: ${entry.afterKm} km${entry.savingsKm > 0 ? ` (−${entry.savingsKm} km)` : ''}`,
          }),
        ];
        if (entry.missingCoordinates.length) {
          lines.push(element('p', { className: 'hint', textContent: `Sin coordenadas: ${entry.missingCoordinates.join(', ')}` }));
        }
        // Solo se propone reordenar cuando vale la pena (≥ 20 % y ≥ 1 km menos).
        if (entry.suggestion) {
          lines.push(element('ol', {}, titlesFor(chapter, entry.order).map((title) => element('li', { textContent: title }))));
          const apply = element('button', { type: 'button', textContent: 'Aplicar orden sugerido' });
          apply.addEventListener('click', () => {
            const current = readPackage();
            if (!current) return (error.textContent = 'El JSON ya no es válido: vuelve a validarlo.');
            const next = applySuggestedOrder(current, entry.chapterId, entry.order);
            writePackage(next);
            status.textContent = `Orden aplicado en ${entry.title}. Revisa las horas y "cómo llegar" antes de publicar.`;
            renderReport(next, start);
          });
          lines.push(element('p', {}, [apply]));
        } else {
          lines.push(element('p', { className: 'hint', textContent: 'El orden actual ya es un buen recorrido.' }));
        }
        return element('section', { className: 'route-day' }, lines);
      }),
    );
  }

  button.addEventListener('click', async () => {
    error.textContent = '';
    status.textContent = '';
    const storyPackage = readPackage();
    if (!storyPackage) {
      error.textContent = 'Primero pega un Story Package válido (botón "Validar package").';
      return;
    }
    button.disabled = true;
    try {
      let briefJson = null;
      const tripId = getTripId?.() ?? '';
      if (tripId) {
        try {
          briefJson = (await getTripBrief(tripId, options())).brief?.json ?? null;
        } catch (problem) {
          if (!(problem instanceof StudioApiError)) throw problem;
          status.textContent = `No se pudo leer el viaje (${problem.message}); se usará el centro de la ciudad.`;
        }
      }
      const city = briefJson?.destination?.cityName ?? storyPackage.metadata.destination;
      const country = briefJson?.destination?.countryCode ?? storyPackage.metadata.destinationCountryCode;
      const geocode = (params) => geocodePlace(params, options());

      const { storyPackage: located, found, notFound } = await geocodeMissingCoordinates(storyPackage, {
        geocode,
        city,
        country,
        onProgress: ({ done, total, current }) => {
          status.textContent = total ? `Buscando coordenadas ${Math.min(done + 1, total)} de ${total}${current ? `: ${current}` : ''}…` : '';
        },
      });
      if (found.length) writePackage(located);

      let start = startPointFromBrief(briefJson, located);
      if (!start && city) {
        const { result } = await geocode({ q: city, country });
        start = normalizeCoordinates(result?.coordinates);
      }
      status.textContent = [
        found.length ? `Se agregaron ${found.length} coordenada(s) al JSON.` : 'No faltaban coordenadas.',
        notFound.length ? `Sin resultado: ${notFound.map((entry) => entry.query).join(', ')}.` : '',
        start ? '' : 'Sin punto de partida conocido.',
      ].filter(Boolean).join(' ');
      renderReport(located, start);
    } catch (problem) {
      error.textContent = problem instanceof StudioApiError ? problem.message : 'No se pudieron revisar los recorridos.';
    } finally {
      button.disabled = false;
    }
  });
}
