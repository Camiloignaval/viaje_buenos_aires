# Alaia — Web Push y acompañamiento mínimo

## Alcance

La suscripción Web Push usa la API estándar, Service Worker y VAPID. La clave privada no llega al navegador: se configura solamente en Vercel con `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` y `VAPID_SUBJECT`. El endpoint y sus claves se consideran capacidades secretas: se guardan sin logging y vinculados al usuario autenticado.

Una suscripción corresponde a un dispositivo y un usuario; un usuario puede tener varios dispositivos. `endpointHash` es único e idempotente. Un 404/410 del proveedor borra la suscripción. El contenido visible en lock screen es neutral, sin nombres, fechas, notas, fotos ni ubicación.

## Consentimiento y plataformas

El permiso solo se solicita tras pulsar **Permitir acompañamiento** y con al menos un viaje. Nunca durante login o carga. En iPhone/iPad Safari no se solicita desde el navegador: se muestran instrucciones para instalar y abrir Alaia. WebKit documenta que Web Push en iOS/iPadOS requiere una web app agregada al inicio y una interacción directa: <https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/>.

Android/Chromium conserva `beforeinstallprompt`, lo captura temprano y lo dispara solamente por CTA. No se promete abrir una PWA instalada ni transferir una sesión entre Safari y standalone.

## Acompañamiento y scheduler

`lib/companionEngine.js` es puro y timezone-safe: decide, por persona y viaje, si hoy (en la zona del destino) corresponde un mensaje: víspera (`beforeTrip`), inicio, días intermedios con historia publicada y último día (`duringTrip`) y **un único** aviso el día siguiente al regreso (`afterTrip`: "El libro de su viaje quedó abierto"). Después, nada más. Requiere `pushPreferences.enabled` (opt-in). No hay geofencing, ubicación permanente, IA, clima ni notificaciones de actividades.

**Scheduler.** `GET /api/cron/companion` (Vercel Cron) exige `Authorization: Bearer ${CRON_SECRET}` y falla cerrado (503) si `CRON_SECRET` no está configurado. Ejecuta `runCompanionDispatch` (`lib/platformPush.js`): viajes no archivados cercanos a hoy, miembros con opt-in y dispositivo suscrito, como máximo **un push por persona, viaje y día local**, idempotente con la clave `push:companion:<tripId>:<userId>:<fecha>` en `notificationDeliveries`. Solo envía dentro de la ventana local 07:00–21:59 del destino (desde el desbloqueo editorial del capítulo). Un 404/410 del proveedor borra la suscripción. Los logs guardan solo conteos.

**Plan de Vercel.** En Hobby, Cron corre como máximo una vez por día y sin minuto garantizado dentro de la hora (<https://vercel.com/docs/cron-jobs/usage-and-pricing>); un horario más frecuente hace fallar el deploy. Por eso `vercel.json` programa `0 13 * * *` (13:00 UTC), que cae dentro de la ventana para destinos entre UTC-6 y UTC+8 (México, Colombia, Argentina, España, Asia hasta +8). En Pro conviene cambiarlo a `0 * * * *`: el mensaje sale en la primera corrida desde las 07:00 locales de cada destino y la idempotencia evita repeticiones.

## Validación operativa

Antes de habilitar el envío real hay que configurar las tres variables VAPID en Vercel y obtener consentimiento explícito. El botón de prueba se limita a los propios dispositivos y lleva a `/trips`; no se envió ninguna notificación real durante el desarrollo.
