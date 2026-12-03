import assert from 'node:assert/strict';
import test from 'node:test';
import { SEND_WINDOW, companionEventForTrip, isWithinSendWindow, localHour, selectCompanionEvents } from './companionEngine.js';

const BA = 'America/Argentina/Buenos_Aires';
const trip = { id: 'ba-1', baseStoryId: 'ba-2026', destination: { cityName: 'Buenos Aires', timezone: BA }, startDateTime: '2026-07-15T12:00:00Z', endDateTime: '2026-07-18T12:00:00Z' };
const preferences = { enabled: true, beforeTrip: true, duringTrip: true, afterTrip: true, futureMemories: true };

test('companion engine selecciona eventos por fecha local y preferencias', () => {
  assert.equal(companionEventForTrip({ trip, preferences, now: new Date('2026-07-14T15:00:00Z'), timeZone: BA }).type, 'before-trip');
  assert.equal(companionEventForTrip({ trip, preferences, now: new Date('2026-07-15T15:00:00Z'), timeZone: BA }).type, 'start');
  assert.equal(companionEventForTrip({ trip, preferences: { ...preferences, duringTrip: false }, now: new Date('2026-07-15T15:00:00Z'), timeZone: BA }), null);
  assert.equal(companionEventForTrip({ trip, preferences: { ...preferences, beforeTrip: false }, now: new Date('2026-07-14T15:00:00Z'), timeZone: BA }), null);
  // Sin opt-in global no hay nada.
  assert.equal(companionEventForTrip({ trip, preferences: { ...preferences, enabled: false }, now: new Date('2026-07-15T15:00:00Z'), timeZone: BA }), null);
});

test('companion engine usa la zona del destino por defecto y arma el deep link al viaje', () => {
  const event = companionEventForTrip({ trip, preferences, now: new Date('2026-07-16T15:00:00Z') });
  assert.equal(event.type, 'day');
  assert.equal(event.path, '/trips/ba-1');
  assert.equal(event.title, 'Alaia');
  assert.equal(event.date, '2026-07-16');
  // Días intermedios solo con historia publicada (si no, no hay página que leer).
  assert.equal(companionEventForTrip({ trip: { ...trip, baseStoryId: null }, preferences, now: new Date('2026-07-16T15:00:00Z') }), null);
});

test('companion engine lee fechas sin offset como calendario literal del destino (sin corrimiento por zona del servidor)', () => {
  const localTrip = { id: 'ba-2', destination: { cityName: 'Buenos Aires' }, startDateTime: '2026-07-15T23:30', endDateTime: '2026-07-18T23:30' };
  // Con el bug, "2026-07-15T23:30" se leía en la zona del servidor y en Tokio caía el 16.
  assert.equal(companionEventForTrip({ trip: localTrip, preferences, now: new Date('2026-07-15T03:00:00Z'), timeZone: 'Asia/Tokyo' }).type, 'start');
  assert.equal(companionEventForTrip({ trip: localTrip, preferences, now: new Date('2026-07-18T15:00:00Z'), timeZone: BA }).type, 'last-day');
});

test('companion engine: después del regreso, solo UN aviso al día siguiente y nada más', () => {
  const returned = companionEventForTrip({ trip, preferences, now: new Date('2026-07-19T15:00:00Z'), timeZone: BA });
  assert.equal(returned.type, 'returned');
  assert.match(returned.body, /El libro de su viaje quedó abierto/);
  assert.equal(companionEventForTrip({ trip, preferences: { ...preferences, afterTrip: false }, now: new Date('2026-07-19T15:00:00Z'), timeZone: BA }), null);
  for (const day of ['2026-07-20', '2026-07-25', '2026-08-30']) {
    assert.equal(companionEventForTrip({ trip, preferences, now: new Date(`${day}T15:00:00Z`), timeZone: BA }), null, day);
  }
});

test('companion engine omite viajes archivados', () => {
  assert.equal(companionEventForTrip({ trip: { ...trip, status: 'archived' }, preferences, now: new Date('2026-07-15T15:00:00Z'), timeZone: BA }), null);
});

test('companion engine: copy tranquilo, sin contadores, urgencia ni datos privados', () => {
  const days = ['2026-07-14', '2026-07-15', '2026-07-16', '2026-07-18', '2026-07-19'];
  for (const day of days) {
    const event = companionEventForTrip({ trip, preferences, now: new Date(`${day}T15:00:00Z`), timeZone: BA });
    assert.ok(event, day);
    assert.doesNotMatch(event.body, /\d|!|racha|no te pierdas|últim[ao] oportunidad|Buenos Aires/i, day);
  }
});

test('ventana de envío local: desde el desbloqueo del capítulo (07:00) y nunca de noche', () => {
  assert.deepEqual(SEND_WINDOW, { fromHour: 7, untilHour: 22 });
  // 10:00 UTC = 07:00 en Buenos Aires.
  assert.equal(localHour(new Date('2026-07-15T10:00:00Z'), BA), 7);
  assert.equal(isWithinSendWindow(new Date('2026-07-15T09:59:00Z'), BA), false);
  assert.equal(isWithinSendWindow(new Date('2026-07-15T10:00:00Z'), BA), true);
  assert.equal(isWithinSendWindow(new Date('2026-07-16T00:59:00Z'), BA), true); // 21:59
  assert.equal(isWithinSendWindow(new Date('2026-07-16T01:00:00Z'), BA), false); // 22:00
  assert.equal(isWithinSendWindow(new Date('2026-07-15T10:00:00Z'), 'Zona/Inexistente'), false);
  // El cron diario de 13:00 UTC cae dentro de la ventana de México a Asia (+8).
  const daily = new Date('2026-07-15T13:00:00Z');
  for (const zone of ['America/Mexico_City', 'America/Bogota', BA, 'Europe/Madrid', 'Asia/Shanghai']) {
    assert.equal(isWithinSendWindow(daily, zone), true, zone);
  }
});

test('companion engine no duplica eventos ya registrados', () => {
  const events = selectCompanionEvents({ trips: [trip], preferences, now: new Date('2026-07-15T15:00:00Z'), timeZone: BA, sentKeys: new Set(['ba-1:start:2026-07-15']) });
  assert.deepEqual(events, []);
});
