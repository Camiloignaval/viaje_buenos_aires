import { readFile } from "node:fs/promises";
import { STORY_MANIFESTS } from "../src/content/stories/catalog.js";
import { loadStoryPackage } from "../src/story/storyPackage/storyPackage.js";
import { getPlatformCollection, isPlatformMongoConfigured } from "./platformMongo.js";

const PUBLISHED = "published";

// Colección del catálogo runtime: historias publicadas por el admin sin
// redesplegar. El registro estático (catalog.js) siempre tiene prioridad.
export const CATALOG_STORIES_COLLECTION = "catalogStories";

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function assertStoryManifest(manifest, index) {
  const context = `Catálogo de historias: descriptor[${index}]`;
  if (!manifest || typeof manifest !== "object") throw new Error(`${context} inválido.`);
  for (const field of ["catalogId", "storyPackageId", "status", "packageUrl", "selection", "compatibility", "media"]) {
    if (!(field in manifest)) throw new Error(`${context}: falta ${field}.`);
  }
  if (!nonEmpty(manifest.catalogId) || !nonEmpty(manifest.storyPackageId)) {
    throw new Error(`${context}: identidades inválidas.`);
  }
  if (!(manifest.packageUrl instanceof URL)) throw new Error(`${context}: packageUrl debe ser URL.`);
  if (!nonEmpty(manifest.selection?.title) || !nonEmpty(manifest.selection?.destination)) {
    throw new Error(`${context}: selection incompleta.`);
  }
  if (!nonEmpty(manifest.media?.basePath) || !Array.isArray(manifest.media?.required)) {
    throw new Error(`${context}: media incompleta.`);
  }
}

export function createStoryRegistry(manifests) {
  const registry = new Map();
  manifests.forEach((manifest, index) => {
    assertStoryManifest(manifest, index);
    if (registry.has(manifest.catalogId)) {
      throw new Error(`Catálogo de historias: id duplicado "${manifest.catalogId}". Cada historia debe tener un id único.`);
    }
    registry.set(manifest.catalogId, manifest);
  });
  return registry;
}

const STORY_REGISTRY = createStoryRegistry(STORY_MANIFESTS);
const packageCache = new Map();

// --- Catálogo runtime (Mongo) ----------------------------------------------

let catalogCollectionProvider = null;

/** Solo para tests: inyecta la colección `catalogStories` (o null para restaurar). */
export function setCatalogStoriesCollectionProvider(provider) {
  catalogCollectionProvider = provider;
}

async function getCatalogStoriesCollection() {
  if (catalogCollectionProvider) return catalogCollectionProvider();
  if (!isPlatformMongoConfigured()) return null;
  return getPlatformCollection(CATALOG_STORIES_COLLECTION);
}

async function findRuntimeStory(catalogId) {
  if (!nonEmpty(catalogId) || STORY_REGISTRY.has(catalogId)) return null;
  const collection = await getCatalogStoriesCollection();
  if (!collection) return null;
  const doc = await collection.findOne({ catalogId, status: PUBLISHED });
  return doc ?? null;
}

// --- Lookups síncronos del registro estático --------------------------------

export function isStaticBaseStory(catalogId) {
  return STORY_REGISTRY.get(catalogId)?.status === PUBLISHED;
}

export function listBaseStoryIds() {
  return [...STORY_REGISTRY.values()]
    .filter(({ status }) => status === PUBLISHED)
    .map(({ catalogId }) => catalogId);
}

export function getStoryManifest(catalogId) {
  return STORY_REGISTRY.get(catalogId) ?? null;
}

function sameText(left, right) {
  return String(left ?? "").trim().localeCompare(String(right ?? "").trim(), undefined, { sensitivity: "accent" }) === 0;
}

function datePart(value) {
  return typeof value === "string" ? value.slice(0, 10) : "";
}

/** Regla pura de compatibilidad (destino + fechas). Nunca selecciona historias. */
export function matchesStoryCompatibility(compatibility = {}, trip) {
  const destination = trip?.destination;
  if (!destination || typeof destination !== "object") return false;

  if (Array.isArray(compatibility.destinationCountryCodes)
    && !compatibility.destinationCountryCodes.includes(destination.countryCode)) return false;
  if (Array.isArray(compatibility.destinationCityNames)
    && !compatibility.destinationCityNames.some((city) => sameText(city, destination.cityName))) return false;
  if (compatibility.travelDates) {
    if (datePart(trip.startDateTime) !== compatibility.travelDates.start
      || datePart(trip.endDateTime) !== compatibility.travelDates.end) return false;
  }
  return true;
}

/** Compatibilidad derivada del viaje para una historia publicada a medida. */
export function compatibilityFromTrip(trip) {
  return {
    requiresExplicitAssignment: true,
    personalized: true,
    destinationCountryCodes: [trip.destination.countryCode],
    destinationCityNames: [trip.destination.cityName],
    travelDates: { start: datePart(trip.startDateTime), end: datePart(trip.endDateTime) },
  };
}

/** Variante síncrona: solo registro estático (asignaciones internas del server). */
export function isStaticBaseStoryCompatibleWithTrip(catalogId, trip) {
  const manifest = getStoryManifest(catalogId);
  if (!manifest || manifest.status !== PUBLISHED) return false;
  return matchesStoryCompatibility(manifest.compatibility ?? {}, trip);
}

// --- Lookups con fallback estático → Mongo ----------------------------------

export async function isRegisteredBaseStory(catalogId) {
  if (isStaticBaseStory(catalogId)) return true;
  return Boolean(await findRuntimeStory(catalogId));
}

/** Valida compatibilidad; nunca selecciona historias por destino. */
export async function isBaseStoryCompatibleWithTrip(catalogId, trip) {
  if (STORY_REGISTRY.has(catalogId)) return isStaticBaseStoryCompatibleWithTrip(catalogId, trip);
  const runtime = await findRuntimeStory(catalogId);
  if (!runtime) return false;
  return matchesStoryCompatibility(runtime.compatibility ?? {}, trip);
}

async function loadStoryPackageById(catalogId) {
  const manifest = STORY_REGISTRY.get(catalogId);
  if (!manifest || manifest.status !== PUBLISHED) return null;

  if (!packageCache.has(catalogId)) {
    const raw = JSON.parse(await readFile(manifest.packageUrl, "utf8"));
    const storyPackage = loadStoryPackage(raw);
    if (storyPackage.storyId !== manifest.storyPackageId) {
      throw new Error(`Catálogo de historias: ${catalogId} declara storyPackageId="${manifest.storyPackageId}" pero carga "${storyPackage.storyId}".`);
    }
    packageCache.set(catalogId, storyPackage);
  }
  return packageCache.get(catalogId);
}

export function publicBaseStorySummary(manifest, storyPackage) {
  return {
    storyId: manifest.catalogId,
    packageStoryId: storyPackage.storyId,
    version: storyPackage.schemaVersion,
    title: manifest.selection.title,
    destination: manifest.selection.destination,
    status: manifest.status,
    source: manifest.source,
    immutable: manifest.immutable,
    compatibility: manifest.compatibility,
    mediaBasePath: manifest.media.basePath,
  };
}

function runtimeManifest(doc) {
  return {
    catalogId: doc.catalogId,
    status: doc.status,
    source: "runtime",
    immutable: false,
    compatibility: doc.compatibility,
    selection: {
      title: doc.storyPackage?.metadata?.title ?? doc.catalogId,
      destination: doc.storyPackage?.metadata?.destination ?? "",
    },
    media: { basePath: "" },
  };
}

export async function listBaseStories() {
  const summaries = [];
  for (const catalogId of listBaseStoryIds()) {
    const manifest = STORY_REGISTRY.get(catalogId);
    const storyPackage = await loadStoryPackageById(catalogId);
    summaries.push(publicBaseStorySummary(manifest, storyPackage));
  }
  const collection = await getCatalogStoriesCollection();
  if (collection) {
    const docs = await collection.find({ status: PUBLISHED }).toArray();
    for (const doc of docs) summaries.push(publicBaseStorySummary(runtimeManifest(doc), doc.storyPackage));
  }
  return summaries;
}

// Traducción única catálogo editorial → Story Package. Nunca usa un default.
export async function getBaseStory(catalogId) {
  const manifest = STORY_REGISTRY.get(catalogId);
  if (manifest) {
    const storyPackage = await loadStoryPackageById(catalogId);
    if (!storyPackage) return null;
    return { ...publicBaseStorySummary(manifest, storyPackage), storyPackage };
  }

  const runtime = await findRuntimeStory(catalogId);
  if (!runtime) return null;
  // Se revalida al leer: lo que vive en Mongo nunca se sirve sin pasar el contrato.
  const storyPackage = loadStoryPackage(runtime.storyPackage);
  return { ...publicBaseStorySummary(runtimeManifest(runtime), storyPackage), storyPackage };
}

// --- Publicación runtime ----------------------------------------------------

export function runtimeCatalogIdForTrip(tripId) {
  return `trip-${tripId}`;
}

export function runtimeStoryPackageIdForTrip(tripId) {
  return `story-${tripId}`;
}

/**
 * Upsert idempotente de una historia a medida en `catalogStories`. El llamador
 * ya validó el paquete (loadStoryPackage) y su compatibilidad con el viaje.
 */
export async function upsertRuntimeStory({ trip, storyPackage, now = new Date().toISOString() }) {
  const collection = await getCatalogStoriesCollection();
  if (!collection) throw new Error("El catálogo runtime necesita MongoDB configurado.");
  const tripId = String(trip._id);
  const catalogId = runtimeCatalogIdForTrip(tripId);
  if (typeof collection.createIndex === "function") {
    await collection.createIndex({ catalogId: 1 }, { unique: true });
  }
  await collection.updateOne(
    { catalogId },
    {
      $set: {
        catalogId,
        storyPackageId: storyPackage.storyId,
        tripId,
        status: PUBLISHED,
        compatibility: compatibilityFromTrip(trip),
        storyPackage,
        updatedAt: now,
      },
      $setOnInsert: { createdAt: now },
    },
    { upsert: true },
  );
  return catalogId;
}
