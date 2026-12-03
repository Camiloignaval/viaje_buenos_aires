import { ObjectId } from 'mongodb';
import { getSharedMongoClient } from './mongodb.js';
import { getPlatformConfig, requireConfigValue } from './platformConfig.js';
import { ValidationError } from './platformErrors.js';

export const PLATFORM_COLLECTIONS = Object.freeze({
  users: 'users',
  trips: 'trips',
  storyPackages: 'storyPackages',
  tripStates: 'tripStates',
  memories: 'memories',
  mediaAssets: 'mediaAssets',
  storyMedia: 'storyMedia',
  authCodes: 'authCodes',
  feedback: 'feedback',
  notificationDeliveries: 'notificationDeliveries',
  tripInvitations: 'tripInvitations',
  contextExchangeRates: 'contextExchangeRates',
  pushSubscriptions: 'pushSubscriptions',
  pushEvents: 'pushEvents',
});

export function isPlatformMongoConfigured() {
  return Boolean(getPlatformConfig().database.mongodbUri);
}

// Mismo MongoClient que el resto del backend (ver lib/mongodb.js): una
// conexión fallida no queda cacheada.
function getClientPromise() {
  return getSharedMongoClient(requireConfigValue(getPlatformConfig().database.mongodbUri, 'MONGODB_URI'));
}

// Índices de integridad. Idempotentes (createIndex no hace nada si ya existe),
// memoizados por proceso y best-effort: si uno falla (p. ej. hay emails
// duplicados previos y el único no puede crearse) se avisa y la app sigue.
// `authCodes` guarda UN documento por email (request-code hace upsert por
// email), así que el índice único es correcto.
export const PLATFORM_INDEXES = Object.freeze([
  { collection: PLATFORM_COLLECTIONS.users, key: { email: 1 }, options: { name: 'email_unique', unique: true } },
  { collection: PLATFORM_COLLECTIONS.authCodes, key: { email: 1 }, options: { name: 'email_unique', unique: true } },
  { collection: PLATFORM_COLLECTIONS.trips, key: { 'members.userId': 1 }, options: { name: 'members_userId' } },
]);

let platformIndexesPromise = null;

export function ensurePlatformIndexes(db, { logger = console } = {}) {
  if (!platformIndexesPromise) {
    platformIndexesPromise = Promise.all(
      PLATFORM_INDEXES.map(({ collection, key, options }) =>
        Promise.resolve()
          .then(() => db.collection(collection).createIndex(key, options))
          .catch((error) => {
            logger.warn(
              `[platformMongo] No se pudo asegurar el índice ${collection}.${options.name}:`,
              error?.message ?? error
            );
          })
      )
    ).then(() => undefined);
  }
  return platformIndexesPromise;
}

export function resetPlatformIndexesForTests() {
  platformIndexesPromise = null;
}

export async function getPlatformDb() {
  const client = await getClientPromise();
  const db = client.db();
  // No se espera: la creación de índices no debe sumar latencia a la request.
  void ensurePlatformIndexes(db);
  return db;
}

export async function getPlatformCollection(name) {
  const db = await getPlatformDb();
  return db.collection(name);
}

export function toObjectId(value, fieldName = 'id') {
  if (value instanceof ObjectId) {
    return value;
  }
  if (typeof value === 'string' && ObjectId.isValid(value)) {
    return new ObjectId(value);
  }
  throw new ValidationError(`${fieldName} inválido.`);
}

export const getUsersCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.users);
export const getTripsCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.trips);
export const getStoryPackagesCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.storyPackages);
export const getTripStatesCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.tripStates);
export const getMemoriesCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.memories);
export const getMediaAssetsCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.mediaAssets);
export const getStoryMediaCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.storyMedia);
export const getAuthCodesCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.authCodes);
export const getFeedbackCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.feedback);
export const getNotificationDeliveriesCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.notificationDeliveries);
export const getTripInvitationsCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.tripInvitations);
export const getContextExchangeRatesCollection = () =>
  getPlatformCollection(PLATFORM_COLLECTIONS.contextExchangeRates);
export const getPushSubscriptionsCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.pushSubscriptions);
export const getPushEventsCollection = () => getPlatformCollection(PLATFORM_COLLECTIONS.pushEvents);
