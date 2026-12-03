// Cliente mínimo de /api/admin/** para Alaia Studio. Sin DOM: testeable en node.

export const ADMIN_TOKEN_STORAGE_KEY = 'alaia.studio.adminToken';

export class StudioApiError extends Error {
  constructor(message, status, issues = []) {
    super(message);
    this.name = 'StudioApiError';
    this.status = status;
    this.issues = issues;
  }
}

export async function adminRequest(path, { token, method = 'GET', body, fetchImpl = globalThis.fetch } = {}) {
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetchImpl(path, {
    method,
    headers,
    credentials: 'include',
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    throw new StudioApiError(payload?.error ?? `Error ${response.status}`, response.status, payload?.issues ?? []);
  }
  return payload;
}

// Pendientes = viajes sin historia + viajes cuya historia quedó desalineada
// porque el viajero cambió las fechas (needs-update).
export async function listPendingTrips(options) {
  const [requested, needsUpdate] = await Promise.all([
    adminRequest('/api/admin/trips?storyStatus=requested', options),
    adminRequest('/api/admin/trips?storyStatus=needs-update', options),
  ]);
  return { trips: [...(needsUpdate?.trips ?? []), ...(requested?.trips ?? [])] };
}

export function getTripBrief(tripId, options) {
  return adminRequest(`/api/admin/trips/${encodeURIComponent(tripId)}/brief`, options);
}

export function publishTripStory(tripId, storyPackage, options) {
  return adminRequest(`/api/admin/trips/${encodeURIComponent(tripId)}/story`, {
    ...options,
    method: 'POST',
    body: { storyPackage },
  });
}

export function tripOptionLabel(trip) {
  const start = trip.startDateTime ? trip.startDateTime.slice(0, 10) : '';
  const end = trip.endDateTime ? trip.endDateTime.slice(0, 10) : '';
  const dates = start ? ` · ${start} → ${end}` : '';
  return `${trip.title ?? trip.id} — ${trip.destination ?? ''}${dates}`;
}
