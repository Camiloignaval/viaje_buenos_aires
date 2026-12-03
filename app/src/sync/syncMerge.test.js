import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeChapterStatuses,
  mergeMemories,
  mergeMemoriesDetailed,
  nextServerStamp,
  purgeExpiredTombstones,
} from './syncMerge.js';

const NOW = '2027-01-10T12:00:00.000Z';

test('mergeChapterStatuses: un capítulo solo de un lado se conserva tal cual', () => {
  const merged = mergeChapterStatuses({ 'chapter-1': 'available' }, {});
  assert.deepEqual(merged, { 'chapter-1': 'available' });
});

test('mergeChapterStatuses: ante conflicto, gana el estado más avanzado (nunca retrocede)', () => {
  assert.deepEqual(
    mergeChapterStatuses({ 'chapter-1': 'completed' }, { 'chapter-1': 'started' }),
    { 'chapter-1': 'completed' }
  );
  assert.deepEqual(
    mergeChapterStatuses({ 'chapter-1': 'available' }, { 'chapter-1': 'completed' }),
    { 'chapter-1': 'completed' }
  );
});

test('mergeChapterStatuses: capítulos de ambos lados se combinan todos', () => {
  const merged = mergeChapterStatuses({ 'chapter-1': 'completed' }, { 'chapter-2': 'available' });
  assert.deepEqual(merged, { 'chapter-1': 'completed', 'chapter-2': 'available' });
});

test('mergeMemories: una Memoria que solo existe de un lado se conserva y el servidor la sella', () => {
  const local = [{ id: 'mem-1', note: 'Local.', createdAt: '2027-01-10T09:00:00Z' }];
  const merged = mergeMemories(local, [], { now: NOW });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].note, 'Local.');
  assert.equal(merged[0].serverUpdatedAt, NOW);
  assert.equal(merged[0].dirty, false);
});

test('mergeMemories (cliente viejo, sin dirty): gana la más reciente por updatedAt', () => {
  const local = [{ id: 'mem-1', note: 'Vieja.', favorite: false, createdAt: '2027-01-10T09:00:00Z', updatedAt: '2027-01-10T09:00:00Z' }];
  const remote = [{ id: 'mem-1', note: 'Vieja.', favorite: true, createdAt: '2027-01-10T09:00:00Z', updatedAt: '2027-01-10T10:00:00Z' }];
  const merged = mergeMemories(local, remote, { now: NOW });
  assert.equal(merged.length, 1);
  assert.equal(merged[0].favorite, true);
});

test('mergeMemories (cliente viejo): sin updatedAt, usa createdAt como respaldo', () => {
  const local = [{ id: 'mem-1', note: 'A.', createdAt: '2027-01-10T09:00:00Z' }];
  const remote = [{ id: 'mem-1', note: 'B.', createdAt: '2027-01-10T10:00:00Z' }];
  const merged = mergeMemories(local, remote, { now: NOW });
  assert.equal(merged[0].note, 'B.');
});

test('mergeMemories: Memorias con ids distintos de ambos lados se combinan todas', () => {
  const local = [{ id: 'mem-1', note: 'Local.', createdAt: '2027-01-10T09:00:00Z' }];
  const remote = [{ id: 'mem-2', note: 'Remota.', createdAt: '2027-01-10T09:00:00Z' }];
  const merged = mergeMemories(local, remote, { now: NOW });
  assert.equal(merged.length, 2);
});

test('orden de servidor: un teléfono con el reloj atrasado igual gana si su edición llega después', () => {
  const stored = [{ id: 'm', note: 'del otro', updatedAt: '2027-01-10T11:00:00Z', serverUpdatedAt: '2027-01-10T11:00:01.000Z' }];
  // Reloj del teléfono en 2020: por updatedAt perdería. Por orden de servidor gana.
  const incoming = [{ id: 'm', note: 'mía, después', updatedAt: '2020-01-01T00:00:00Z', serverUpdatedAt: '2027-01-10T11:00:01.000Z', dirty: true }];
  const { memories, changed } = mergeMemoriesDetailed(incoming, stored, { now: NOW });
  assert.equal(memories[0].note, 'mía, después');
  assert.equal(memories[0].serverUpdatedAt, NOW);
  assert.equal(memories[0].updatedAt, '2020-01-01T00:00:00Z', 'el updatedAt del cliente se conserva para mostrar');
  assert.deepEqual([...changed], ['m']);
});

test('orden de servidor: un reloj adelantado NO revierte una edición posterior de otro', () => {
  const stored = [{ id: 'm', note: 'edición nueva', updatedAt: '2027-01-10T11:00:00Z', serverUpdatedAt: '2027-01-10T11:30:00.000Z' }];
  // Copia limpia (no editada) de un teléfono con reloj en 2030: no pisa nada.
  const incoming = [{ id: 'm', note: 'versión vieja', updatedAt: '2030-01-01T00:00:00Z', serverUpdatedAt: '2027-01-10T10:00:00.000Z', dirty: false }];
  const { memories, changed } = mergeMemoriesDetailed(incoming, stored, { now: NOW });
  assert.equal(memories[0].note, 'edición nueva');
  assert.equal(changed.size, 0);
});

test('cliente viejo que edita una copia sellada (dirty:false heredado) sobre la revisión actual: gana', () => {
  const stored = [{ id: 'm', note: 'a', updatedAt: '2027-01-10T09:00:00Z', serverUpdatedAt: '2027-01-10T09:00:01.000Z' }];
  const incoming = [{ id: 'm', note: 'b', updatedAt: '2027-01-10T09:05:00Z', serverUpdatedAt: '2027-01-10T09:00:01.000Z', dirty: false }];
  assert.equal(mergeMemories(incoming, stored, { now: NOW })[0].note, 'b');
});

test('cliente viejo que edita un documento legacy sin sello: gana; una base vieja no', () => {
  const stored = [{ id: 'm', note: 'a', updatedAt: '2027-01-10T09:00:00Z', serverUpdatedAt: null }];
  const edited = [{ id: 'm', note: 'b', updatedAt: '2027-01-10T09:05:00Z', serverUpdatedAt: null, dirty: false }];
  assert.equal(mergeMemories(edited, stored, { now: NOW })[0].note, 'b');

  const stamped = [{ id: 'm', note: 'c', updatedAt: '2027-01-10T09:10:00Z', serverUpdatedAt: '2027-01-10T09:10:00.000Z' }];
  assert.equal(mergeMemories(edited, stamped, { now: NOW })[0].note, 'c');
});

test('nextServerStamp es estrictamente creciente aunque el reloj del servidor repita', () => {
  assert.equal(nextServerStamp(NOW, '2027-01-10T11:00:00.000Z'), NOW);
  assert.equal(nextServerStamp(NOW, NOW), '2027-01-10T12:00:00.001Z');
});

test('lápida: gana sobre una edición vieja y no conserva el contenido', () => {
  const stored = [{ id: 'm', note: 'secreto', photos: ['https://x/a.jpg'], updatedAt: '2027-01-10T09:00:00Z', serverUpdatedAt: '2027-01-10T09:00:00.000Z' }];
  const incoming = [{ id: 'm', note: '', photos: [], deletedAt: '2027-01-10T11:59:00Z', deletedBy: 'device', dirty: true, serverUpdatedAt: '2027-01-10T09:00:00.000Z' }];
  const { memories, changed } = mergeMemoriesDetailed(incoming, stored, { now: NOW, actor: 'user-1' });
  assert.equal(memories[0].deletedAt, '2027-01-10T11:59:00Z');
  assert.equal(memories[0].deletedBy, 'user-1');
  assert.equal(memories[0].note, '');
  assert.deepEqual(memories[0].photos, []);
  assert.ok(changed.has('m'));
});

test('lápida: una edición posterior (dirty) de otro dispositivo no resucita el recuerdo', () => {
  const stored = [{ id: 'm', note: '', photos: [], deletedAt: '2027-01-10T10:00:00Z', deletedBy: 'user-1', serverUpdatedAt: '2027-01-10T10:00:00.000Z' }];
  const incoming = [{ id: 'm', note: 'editado en el otro', updatedAt: '2027-01-10T11:00:00Z', dirty: true }];
  const { memories, changed } = mergeMemoriesDetailed(incoming, stored, { now: NOW });
  assert.equal(memories[0].deletedAt, '2027-01-10T10:00:00Z');
  assert.equal(memories[0].note, '');
  assert.equal(changed.size, 0);
});

test('lápida de foto: se une y una copia vieja con la foto no la trae de vuelta', () => {
  const photo = 'https://res.cloudinary.com/demo/image/upload/v1/alaia/trips/t/a.jpg';
  const stored = [{
    id: 'm', note: 'n', photos: [], updatedAt: '2027-01-10T10:00:00Z', serverUpdatedAt: '2027-01-10T10:00:00.000Z',
    photoTombstones: [{ photo, deletedAt: '2027-01-10T10:00:00Z', deletedBy: 'u' }],
  }];
  const incoming = [{ id: 'm', note: 'nota editada', photos: [photo], updatedAt: '2027-01-10T11:00:00Z', dirty: true, serverUpdatedAt: '2027-01-10T09:00:00.000Z' }];
  const merged = mergeMemories(incoming, stored, { now: NOW });
  assert.equal(merged[0].note, 'nota editada');
  assert.deepEqual(merged[0].photos, []);
  assert.equal(merged[0].photoTombstones.length, 1);
});

test('lápidas de más de 90 días se purgan y una copia limpia ya conocida no las resucita', () => {
  const old = { id: 'viejo', deletedAt: '2026-09-01T00:00:00Z', serverUpdatedAt: '2026-09-01T00:00:00.000Z', note: '', photos: [] };
  const recent = { id: 'reciente', deletedAt: '2027-01-01T00:00:00Z', serverUpdatedAt: '2027-01-01T00:00:00.000Z', note: '', photos: [] };
  assert.deepEqual(purgeExpiredTombstones([old, recent], NOW).map((m) => m.id), ['reciente']);

  const { memories, purgedIds } = mergeMemoriesDetailed([], [old, recent], { now: NOW });
  assert.deepEqual(memories.map((m) => m.id), ['reciente']);
  assert.deepEqual(purgedIds, ['viejo']);

  // Un teléfono que estuvo 90 días sin abrir manda su copia limpia del recuerdo ya purgado.
  const stale = [{ id: 'viejo', note: 'volví', dirty: false, serverUpdatedAt: '2026-08-01T00:00:00.000Z' }];
  assert.deepEqual(mergeMemories(stale, [recent], { now: NOW }).map((m) => m.id), ['reciente']);
});
