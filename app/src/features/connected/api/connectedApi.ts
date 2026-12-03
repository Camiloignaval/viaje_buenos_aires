// Llamadas de red de la Experiencia Conectada, sobre el cliente HTTP compartido
// (@/services/platformClient). Espejo de connected/platformApi.js (getStory,
// getTripMedia). getTrip ya vive en features/trips/api — se reutiliza desde ahí.

import { platformRequest } from "@/services/platformClient";
import type { ConnectedStory, TripMediaItem } from "../types";

/**
 * Historia del viaje. Con `tripId` usa la ruta del propio viaje (solo miembros);
 * sin él, la ruta por id de historia. 404 si todavía no está lista.
 */
export function getStory(storyId: string, tripId?: string | null) {
  const path = tripId
    ? `/api/trips/${encodeURIComponent(tripId)}/story`
    : `/api/stories/${encodeURIComponent(storyId)}`;
  return platformRequest<{ story: ConnectedStory | null }>(path);
}

/** Media (fotos/videos) subida al viaje, más reciente primero. */
export function getTripMedia(tripId: string) {
  return platformRequest<{ media: TripMediaItem[] }>(
    `/api/trips/${encodeURIComponent(tripId)}/media`,
  );
}
