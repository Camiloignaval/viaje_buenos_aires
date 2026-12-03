// Alaia Studio — "Generar borrador con IA".
// Dispara POST /api/admin/trips/:id/generate y sigue el progreso consultando
// GET .../draft. Cuando el borrador está listo lo carga en el textarea del
// Story Package para que el admin lo valide, revise y publique con los botones
// existentes. Nada se publica automáticamente.
//
// La lógica (runDraftGeneration, describeDraft) no toca el DOM: testeable en node.

import { StudioApiError, adminRequest } from './studioApi.js';

export const DRAFT_POLL_INTERVAL_MS = 4000;

export function requestDraftGeneration(tripId, step, options) {
  return adminRequest(`/api/admin/trips/${encodeURIComponent(tripId)}/generate`, {
    ...options,
    method: 'POST',
    body: { step },
  });
}

export function getTripDraft(tripId, options) {
  return adminRequest(`/api/admin/trips/${encodeURIComponent(tripId)}/draft`, options);
}

function formatElapsed(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} min ${String(seconds % 60).padStart(2, '0')} s` : `${seconds} s`;
}

/** Texto de estado en español para un borrador (o su ausencia). */
export function describeDraft(draft, { elapsedMs } = {}) {
  const elapsed = elapsedMs != null ? ` (${formatElapsed(elapsedMs)})` : '';
  if (!draft) return 'Todavía no hay un borrador generado para este viaje.';
  if (draft.status === 'generating') {
    if (draft.phase === 'repair' || draft.phase === 'repair-pending') {
      return `Corrigiendo el borrador con las observaciones del validador…${elapsed}`;
    }
    return `Generando el borrador con IA… puede tardar unos minutos${elapsed}.`;
  }
  if (draft.status === 'ready') return 'Borrador listo. Revísalo en el editor, valídalo y publícalo cuando te convenza.';
  return draft.error ?? 'La generación falló.';
}

const isFinal = (draft) => draft && draft.status !== 'generating';

/**
 * Lanza la generación y espera el resultado por polling. Resuelve con el
 * borrador final (`ready` o `failed`) o lanza StudioApiError si el servidor
 * rechaza la petición (503 sin IA, 404, 409 de un viaje sin datos…).
 */
export async function runDraftGeneration({
  tripId,
  requestOptions,
  onUpdate = () => {},
  generate = requestDraftGeneration,
  fetchDraft = getTripDraft,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  intervalMs = DRAFT_POLL_INTERVAL_MS,
  maxPolls = 400,
}) {
  // Huella del borrador previo: así no se confunde un `failed` viejo con el nuevo.
  const before = (await fetchDraft(tripId, requestOptions)).draft;
  let attachToCurrent = false;
  let fatal = null;
  let finalFromPost = null;

  const kick = (step) =>
    generate(tripId, step, requestOptions).then(
      (result) => {
        if (result?.next === 'repair') return kick('repair');
        finalFromPost = result?.draft ?? null;
        return undefined;
      },
      (error) => {
        if (step === 'start' && error instanceof StudioApiError && error.status === 409 && before?.status === 'generating') {
          attachToCurrent = true; // Ya había una en curso: solo se sigue su progreso.
          return;
        }
        // 5xx/red: la función pudo cortarse (p. ej. 504 de Vercel); el polling
        // dirá si el borrador terminó o venció. 4xx/503: error definitivo.
        if (error instanceof StudioApiError && (error.status < 500 || error.status === 503)) fatal = error;
      },
    );
  const inFlight = kick('start');

  const isNew = (draft) =>
    draft && (attachToCurrent || !before || draft.createdAt !== before.createdAt || draft.updatedAt !== before.updatedAt);

  for (let poll = 0; poll < maxPolls; poll += 1) {
    await sleep(intervalMs);
    if (fatal) throw fatal;
    if (isFinal(finalFromPost)) {
      onUpdate(finalFromPost);
      return finalFromPost;
    }
    const { draft } = await fetchDraft(tripId, requestOptions);
    if (fatal) throw fatal;
    if (!isNew(draft)) continue;
    onUpdate(draft);
    if (isFinal(draft)) {
      await Promise.race([inFlight, sleep(0)]);
      return draft;
    }
  }
  throw new StudioApiError('La generación sigue en curso. Vuelve a consultar en unos minutos.', 0);
}

// --- DOM -------------------------------------------------------------------

function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

/**
 * Monta el panel en `root`. `tripIdInput` es el campo Trip ID existente;
 * `jsonInput` el textarea del Story Package.
 */
export function mountStudioAi({ root, tripIdInput, tripSelect, jsonInput, getRequestOptions }) {
  const generateButton = element('button', { type: 'button', textContent: 'Generar borrador con IA' });
  const loadButton = element('button', { type: 'button', textContent: 'Cargar borrador en el editor', hidden: true });
  const status = element('p', { className: 'hint' });
  const error = element('p', { className: 'error' });
  const issues = element('ul', { className: 'issues' });
  let lastDraft = null;

  root.append(
    element('legend', { textContent: 'Borrador con IA' }),
    element('p', {
      className: 'hint',
      textContent:
        'Genera el Story Package del viaje elegido con Claude. El resultado queda como borrador: se carga en el editor de arriba para que lo valides, ajustes y publiques.',
    }),
    element('p', {}, [generateButton, ' ', loadButton]),
    status,
    error,
    issues,
  );

  const params = new URLSearchParams(globalThis.location?.search ?? '');
  if (params.get('trip') && !tripIdInput.value) tripIdInput.value = params.get('trip');

  const tripId = () => tripIdInput.value.trim();

  function showIssues(list = []) {
    issues.replaceChildren(...list.map((issue) => element('li', { textContent: issue })));
  }

  function loadIntoEditor(draft) {
    if (!draft?.storyPackage) return;
    jsonInput.value = `${JSON.stringify(draft.storyPackage, null, 2)}\n`;
    jsonInput.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function render(draft, extra = {}) {
    lastDraft = draft;
    status.textContent = describeDraft(draft, extra);
    error.textContent = draft?.status === 'failed' ? 'El borrador necesita correcciones:' : '';
    showIssues(draft?.status === 'failed' ? draft.issues : []);
    loadButton.hidden = !draft?.storyPackage;
  }

  async function refresh() {
    error.textContent = '';
    showIssues();
    if (!tripId()) {
      status.textContent = 'Elige un viaje para generar su borrador.';
      return;
    }
    try {
      const { draft, ai } = await getTripDraft(tripId(), getRequestOptions());
      render(draft);
      generateButton.disabled = !ai?.available;
      if (!ai?.available && ai?.error) error.textContent = ai.error;
    } catch (failure) {
      // Sin token todavía o viaje inválido: el panel queda en espera.
      status.textContent = failure instanceof StudioApiError ? failure.message : 'No se pudo consultar el borrador.';
    }
  }

  generateButton.addEventListener('click', async () => {
    const id = tripId();
    if (!id) {
      error.textContent = 'Indica el Trip ID primero.';
      return;
    }
    generateButton.disabled = true;
    error.textContent = '';
    showIssues();
    const startedAt = Date.now();
    status.textContent = describeDraft({ status: 'generating', phase: 'initial' }, { elapsedMs: 0 });
    try {
      const draft = await runDraftGeneration({
        tripId: id,
        requestOptions: getRequestOptions(),
        onUpdate: (update) => render(update, { elapsedMs: Date.now() - startedAt }),
      });
      render(draft);
      if (draft.status === 'ready') loadIntoEditor(draft);
    } catch (failure) {
      error.textContent = failure instanceof StudioApiError ? failure.message : 'No se pudo generar el borrador.';
      showIssues(failure?.issues ?? []);
    } finally {
      generateButton.disabled = false;
    }
  });

  loadButton.addEventListener('click', () => loadIntoEditor(lastDraft));
  tripIdInput.addEventListener('change', refresh);
  tripSelect?.addEventListener('change', refresh);

  return { refresh };
}
