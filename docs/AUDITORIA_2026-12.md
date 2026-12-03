# Auditoría completa de Alaia — diciembre 2026

**Objetivo del producto:** Alaia como plataforma para crear muchos viajes. El viajero llena el wizard → la info te llega por correo lista para pasársela a una IA → la IA devuelve el Story Package JSON → lo subes → el viaje recibe su historia → la app acompaña durante el viaje → después queda como libro con los recuerdos.

**Cómo se revisó:** recorrido del wizard completo en el navegador (vista móvil, con la API de ubicaciones simulada), lectura del código de frontend y backend, y verificación manual de los hallazgos críticos.

---

## 1. Veredicto corto

- **La experiencia editorial está muy cuidada** (wizard, resumen, capítulos, tono).
- **El pipeline "crear viaje → correo → IA → subir JSON" no existe todavía.** El viaje se crea, se guarda… y nada más: ningún correo, ningún brief, ninguna forma de subir la historia sin tocar código y redesplegar.
- **Los recuerdos de un viaje conectado no salen del teléfono.** No se comparten con la otra persona y se pierden si cambias de celular.
- **Después del viaje, el libro puede quedar trabado** si no cerraron cada día a mano.
- **Hay 3 problemas de seguridad críticos** en endpoints antiguos y en el login.

---

## 2. Seguridad (urgente)

| # | Severidad | Problema | Dónde |
|---|---|---|---|
| S1 | Crítica | `GET/POST/PATCH/DELETE /api/memories` (prototipo antiguo) **sin autenticación**: cualquiera lista, modifica o borra recuerdos | `routes/memories.js`, `routes/memories/[id].js` |
| S2 | Crítica | Inyección NoSQL: `accessToken: {"$ne": ""}` pasa la validación y permite leer o escribir la historia de otro | `routes/alaia/sync.js`, `routes/alaia/photo-upload.js` |
| S3 | Crítica | Login por código: `attempts` se cuenta pero **nunca se revisa**, y no hay límite de envíos → fuerza bruta del código de 6 dígitos y spam de correos | `routes/auth/verify-code.js`, `request-code.js` |
| S4 | Alta | Cualquier usuario logueado puede leer la historia privada de otro viaje (`/api/stories/:id` solo pide sesión) | `routes/stories/*` |
| S5 | Alta | El propio viajero puede asignarse cualquier historia publicada vía PATCH `baseStoryId` | `routes/trips/[tripId].js`, `lib/platformTrips.js` |
| S6 | Alta | Contraseñas legacy que **fallan abiertas** si falta la variable (`UPLOAD_PASSWORD`, `ALAIA_ADMIN_PASSWORD`) | `routes/upload.js`, `video-upload-signature.js`, `alaia/story.js` |
| S7 | Alta | `/api/diagnose-env` público (el mismo archivo dice "borrar") | `routes/diagnose-env.js` |
| S8 | Media | Una variable booleana mal escrita (`ENABLE_X="si"`) tumba **toda** la API con 503 | `lib/platformConfig.js` |
| S9 | Media | Índice único `{tripId, legacyId}` choca con documentos legacy → `/sync` puede fallar siempre | `lib/platformSync.js` |
| S10 | Media | Falta índice único en `users.email` (usuarios duplicados por login concurrente) y TTL en `authCodes` | Mongo |

---

## 3. Pipeline de creación de viajes (lo que pediste)

**Hoy:** wizard → `POST /api/trips` → se guarda con `baseStoryId: null` → el viajero ve "Tu historia todavía no está lista". Fin.

**Falta, en orden:**

1. **Correo al admin con el brief.** `ADMIN_NOTIFICATION_EMAIL` existe en la config y nadie lo usa. Propuesta: al crear el viaje, enviarte un correo con:
   - resumen legible del viaje;
   - **el prompt completo para la IA** (reglas de voz de Alaia + schema v1.4 + "devuelve solo JSON");
   - el JSON del viaje (y adjunto `.json`).
2. **Estado de la historia en el viaje:** `storyStatus: requested → ready`, para que el viajero vea "Estamos preparando su historia, les avisaremos por correo".
3. **Subir la historia sin redesplegar.** Hoy el catálogo es un archivo de código (`catalog.js`). Propuesta: guardar los Story Packages en Mongo y un endpoint de admin protegido `POST /api/admin/trips/:tripId/story` que valida con el mismo validador (`loadStoryPackage`) y la asigna al viaje.
4. **Alaia Studio (`admin.html`)** hoy solo valida y descarga. Agregar: "Copiar prompt", pegar el JSON de la IA, validar y **"Publicar en este viaje"**.
5. **Avisar al viajero:** `sendTripReadyEmail` ya existe y **nunca se llama**. Conectarlo al publicar.
6. **Copy honesto:** "Comenzar esta historia →" promete algo que aún no existe. Cambiar por "Estamos preparando tu historia".

---

## 4. Durante y después del viaje

| # | Prioridad | Problema |
|---|---|---|
| V1 | P0 | **Los recuerdos no se sincronizan en viajes conectados**: el frontend solo usa el sync legacy con token; nunca llama a `/api/trips/:id/sync` ni a `/media-upload`. Sin compartir con la pareja, y pérdida al cambiar de teléfono. |
| V2 | P0 | **Libro trabado post-viaje:** cada capítulo exige cerrar el anterior; meses después siguen en el día 2 y nunca ven la carta final. Propuesta: si la fecha ya pasó, el capítulo se abre igual; tras el viaje, modo libro completo. |
| V3 | P0 | Guardar un recuerdo puede fallar en silencio (cuota llena o modo privado) y aun así se borra lo que estaban escribiendo. |
| V4 | P0 | No se puede **releer** un capítulo ya vivido. |
| V5 | P0 | No se pueden **agregar fotos después de cerrar el día** (lo más común: al volver a casa). |
| V6 | P1 | El "ahora" se congela al abrir la app: con la PWA abierta, el capítulo de mañana no se abre sin recargar. |
| V7 | P1 | Zona horaria inconsistente en el índice y en la portada (se puede desfasar un día). |
| V8 | P1 | "Eliminar" un recuerdo en realidad lo archiva (no es honesto, Art. 11). |
| V9 | P1 | "Ahora no" en notificaciones no se recuerda; el aviso vuelve en cada visita (Art. 3). Además, hoy no hay ningún envío programado: se pide permiso para nada. |
| V10 | P2 | La portada de un viaje terminado sigue diciendo "Entrar al viaje", en presente. En "Mis viajes" los terminados no se distinguen como libros. |

---

## 5. Wizard (visto en el navegador)

- **"Mi pareja" y luego pregunta cuántas personas**, con el campo vacío → debería asumir 2 y saltar el paso.
- **"Omitir por ahora" no avanza**: hay que pulsar además "Continuar".
- **Sin ciudad no se puede crear el viaje:** si la API de ciudades falla, el wizard queda bloqueado (no hay texto libre como respaldo).
- **Moneda fija:** el resumen dice "cuidar cada **peso**" aunque el viaje sea a Portugal.
- **"Lisboa, Lisboa, Portugal":** se repite la ciudad cuando la provincia tiene el mismo nombre.
- **Mezcla de voseo y tú:** "Elegí una fecha" junto a "Escribe una ciudad".
- **Accesibilidad:** las opciones (compañía, motivo, estilo, presupuesto) no tienen nombre para lectores de pantalla.
- **Viajeros:** acepta 51 o 2.5 y solo falla al final.
- **El primer paso tarda ~9 s en aparecer** (los botones se ven antes que la pregunta).
- **Faltan datos útiles para la IA:** nombres de los viajeros, ocasión especial con fecha (cumpleaños, aniversario), ritmo, intereses; "aniversario" y "otro" como motivo.

---

## 6. Plan propuesto por fases

1. **Seguridad** (S1–S10): cerrar o proteger lo legacy, límite de intentos y envíos en el login, historias solo para miembros, índices.
2. **Pipeline de creación** (sección 3): correo con brief + prompt, `storyStatus`, historias en Mongo, endpoint de admin, Studio "Publicar", correo "historia lista".
3. **Que el recuerdo sobreviva** (V1–V6): sync real por viaje, modo libro post-viaje, relectura, fotos después, reloj vivo.
4. **Pulido del wizard y post-viaje** (sección 5, V7–V10).

Variables de entorno nuevas que harían falta: `ADMIN_NOTIFICATION_EMAIL` (ya existe), `ADMIN_API_TOKEN` o `ADMIN_EMAILS`, `ENABLE_TRIP_REQUEST_NOTIFICATIONS`.

---

## 7. Estado tras la implementación (2026-12-03)

Implementado en la rama `chore/auditoria-ux-ui`: secciones 2 a 5 casi completas. Tests: 372 de node + 1195 de Vitest en verde; build OK.

### Cómo se crea ahora la historia de un viaje nuevo

1. El viajero crea el viaje en el wizard. Ve: "Estamos preparando su historia. Les avisaremos por correo cuando esté lista."
2. Te llega un correo a `ADMIN_NOTIFICATION_EMAIL` con el resumen, **el prompt completo** y el JSON del viaje (también adjunto como `trip-<id>.json`).
3. Pegas el prompt en Claude o ChatGPT y copias el JSON que devuelve.
4. Abres `/admin.html` (Alaia Studio), pones el token, eliges el viaje pendiente, pegas el JSON → **Validar** → **Publicar en este viaje**.
5. Los viajeros reciben "Tu historia ya está lista" y la portada del viaje se abre.

### Configuración necesaria en Vercel

| Variable | Para qué |
|---|---|
| `ADMIN_NOTIFICATION_EMAIL` | Dónde llega el correo con el brief |
| `ADMIN_API_TOKEN` | Token para publicar desde Studio (largo y aleatorio) |
| `ADMIN_EMAILS` | Alternativa: emails con sesión que pueden publicar |
| `APP_BASE_URL` | Origen permitido por CORS e invitaciones |
| `ALAIA_ADMIN_PASSWORD` | Endpoint legacy de historias (si falta, queda cerrado) |
| `ENABLE_TRIP_REQUEST_NOTIFICATIONS` | Opcional, por defecto `true` |

### Pasos manuales en MongoDB Atlas

- Borrar el índice viejo `tripId_1_legacyId_1` de `memories` (lo reemplaza `trip_legacy_unique_partial`).
- Si hay emails duplicados en `users` o `authCodes`, deduplicar: si no, los índices únicos no se crean (queda un aviso en logs).

### Pendiente

- Borrado real de recuerdos (hoy "Guardar aparte"): requiere tombstones en el sync.
- TTL en `authCodes` y CSP en `vercel.json`.
- La guía legacy (`index.html` de la raíz) llama a endpoints eliminados (`/api/memories`, `/api/upload`); solo afecta si se configura su `API_BASE`.
- Probar el flujo completo con backend real (login, correo, publicación): en local no hay backend.
