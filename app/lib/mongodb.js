// Conexión a MongoDB compartida por TODO el backend (platformMongo.js,
// alaiaMongo.js y este módulo): un único MongoClient por proceso, cacheado en
// `globalThis` para reutilizarlo entre invocaciones serverless (Mongo Atlas
// tiene un límite de conexiones simultáneas).
//
// Si la conexión falla, la promesa rechazada se descarta del caché: la
// siguiente request reintenta en vez de quedar rota hasta el próximo cold start.
//
// El chequeo de la variable de entorno es DELIBERADAMENTE lazy (dentro de la
// función, no al importar el módulo): un throw a nivel de módulo puede tirar
// abajo todo el proceso de `vercel dev` si algo bundlea/evalúa este archivo
// antes de que el entorno esté cargado.

import { MongoClient } from "mongodb";

const GLOBAL_CACHE_KEY = "_alaiaSharedMongoClient";

function defaultCreateClient(uri) {
  return new MongoClient(uri);
}

/**
 * Devuelve la promesa del MongoClient conectado para `uri`, compartida en el
 * proceso. Una conexión rechazada no queda cacheada.
 */
export function getSharedMongoClient(uri, { createClient = defaultCreateClient } = {}) {
  const cached = globalThis[GLOBAL_CACHE_KEY];
  if (cached && cached.uri === uri) {
    return cached.promise;
  }

  const promise = Promise.resolve()
    .then(() => createClient(uri).connect())
    .catch((error) => {
      if (globalThis[GLOBAL_CACHE_KEY]?.promise === promise) {
        delete globalThis[GLOBAL_CACHE_KEY];
      }
      throw error;
    });
  globalThis[GLOBAL_CACHE_KEY] = { uri, promise };
  return promise;
}

export function resetSharedMongoClientForTests() {
  delete globalThis[GLOBAL_CACHE_KEY];
}

function getClientPromise() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    throw new Error(
      "Falta la variable de entorno MONGODB_URI. Configurala en Vercel (Settings → Environment Variables) o en .env.local para desarrollo con 'vercel dev'."
    );
  }
  return getSharedMongoClient(uri);
}

export async function getDb() {
  const client = await getClientPromise();
  // Sin nombre: usa la base indicada en el propio connection string.
  return client.db();
}
