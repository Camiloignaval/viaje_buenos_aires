// Borradores de historia generados con Claude (Alaia Studio).
//
// Flujo: el admin pide "Generar borrador" → POST /api/admin/trips/:id/generate
// marca el borrador como `generating` y ejecuta UN paso acotado en tiempo
// (generación inicial y, si queda tiempo, la ronda de reparación). El cliente no
// depende de esa respuesta: consulta GET /api/admin/trips/:id/draft hasta ver
// `ready` o `failed`. Nada se publica solo: el admin revisa y publica con el
// flujo existente (POST /api/admin/trips/:id/story).
//
// Privacidad: el prompt lleva nombres y datos del viaje. Nunca se registra el
// prompt, la respuesta ni la clave; los logs solo llevan tripId, modelo, estado
// y uso de tokens.

import Anthropic from '@anthropic-ai/sdk';
import { getPlatformConfig } from './platformConfig.js';
import { FEATURE_FLAGS, isFeatureEnabled } from './platformFlags.js';
import { validateStoryPackage } from '../src/story/storyPackage/storyPackage.js';

export const STORY_DRAFTS_COLLECTION = 'storyDrafts';

export const DRAFT_STATUSES = Object.freeze({
  generating: 'generating',
  ready: 'ready',
  failed: 'failed',
});

export const DRAFT_PHASES = Object.freeze({
  initial: 'initial',
  repairPending: 'repair-pending',
  repair: 'repair',
});

export const DEFAULT_AI_MODEL = 'claude-sonnet-5-5';
export const MAX_OUTPUT_TOKENS = 64_000;
// Margen sobre el presupuesto de tiempo antes de considerar huérfano un
// borrador `generating` (la función pudo morir por el límite de Vercel).
export const LEASE_MARGIN_MS = 60_000;
// Tiempo mínimo que debe quedar en la invocación para intentar la reparación
// en el mismo paso; si no alcanza, queda `repair-pending` para la siguiente.
export const MIN_REPAIR_WINDOW_MS = 150_000;

// Modelos que aceptan `fallbacks: "default"` (beta server-side-fallback).
const SERVER_FALLBACK_MODELS = new Set([
  'claude-sonnet-5-5',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
]);
const SERVER_FALLBACK_BETA = 'server-side-fallback-2026-07-01';
const EFFORT_LEVELS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

const SYSTEM_PROMPT =
  'Eres el equipo editorial de Alaia. Respondes únicamente con un objeto JSON válido (un Story Package), ' +
  'sin texto antes ni después y sin bloques de código markdown.';

export class StoryGenerationError extends Error {
  constructor(message, { code = 'generation_failed', issues = [] } = {}) {
    super(message);
    this.name = 'StoryGenerationError';
    this.code = code;
    this.issues = issues;
  }
}

// --- Disponibilidad --------------------------------------------------------

/**
 * `{ available, status, error }`. Requiere ENABLE_AI_GENERATION y la clave.
 * El mensaje es para el admin (español) y nunca incluye la clave.
 */
export function aiGenerationAvailability(config = getPlatformConfig()) {
  if (!isFeatureEnabled(FEATURE_FLAGS.AI_GENERATION, { config })) {
    return {
      available: false,
      status: 503,
      error: 'La generación con IA está desactivada. Actívala con ENABLE_AI_GENERATION=true en Vercel.',
    };
  }
  if (!config.ai?.hasAnthropicApiKey) {
    return {
      available: false,
      status: 503,
      error: 'Falta configurar ANTHROPIC_API_KEY en Vercel para generar borradores con IA.',
    };
  }
  return { available: true, status: 200, error: null };
}

export function resolveAiSettings(config = getPlatformConfig()) {
  const ai = config.ai ?? {};
  const effort = EFFORT_LEVELS.has(ai.effort) ? ai.effort : 'medium';
  return {
    model: ai.model || DEFAULT_AI_MODEL,
    effort,
    timeBudgetMs: ai.timeBudgetMs > 0 ? ai.timeBudgetMs : 270_000,
  };
}

export function createAnthropicClient({ timeoutMs } = {}) {
  // La clave se lee de process.env aquí y en ningún otro lado.
  return new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: timeoutMs });
}

// --- JSON ------------------------------------------------------------------

function balancedObjectFrom(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

/**
 * Extrae el primer objeto JSON de la respuesta: tolera bloques ```json,
 * texto alrededor y llaves dentro de strings. Lanza StoryGenerationError.
 */
export function extractJsonObject(text) {
  const source = String(text ?? '').trim();
  if (!source) throw new StoryGenerationError('La IA no devolvió contenido.', { code: 'empty_response' });

  const candidates = [source];
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(source);
  if (fenced) candidates.push(fenced[1].trim());
  for (let start = source.indexOf('{'); start !== -1; start = source.indexOf('{', start + 1)) {
    const balanced = balancedObjectFrom(source, start);
    if (balanced) {
      candidates.push(balanced);
      break;
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    } catch {
      // Se prueba el siguiente candidato.
    }
  }
  throw new StoryGenerationError('La respuesta de la IA no contiene un objeto JSON válido.', {
    code: 'invalid_json',
    issues: ['La respuesta no es un objeto JSON válido y completo.'],
  });
}

/** Problemas del contrato + compatibilidad con el viaje (si se inyecta). */
export function storyPackageIssues(storyPackage, { extraIssues } = {}) {
  const issues = validateStoryPackage(storyPackage);
  if (issues.length || !extraIssues) return issues;
  return extraIssues(storyPackage) ?? [];
}

// --- Claude ----------------------------------------------------------------

export function buildRepairText({ previousText, issues }) {
  return [
    'Tu entrega anterior no pasó la validación de Alaia. Estos son los problemas:',
    ...issues.map((issue) => `- ${issue}`),
    '',
    'Esta fue tu entrega anterior:',
    '<entrega_anterior>',
    previousText,
    '</entrega_anterior>',
    '',
    'Corrige SOLO lo necesario para resolver esos problemas, manteniendo el resto del contenido, y devuelve el Story Package COMPLETO como un único objeto JSON válido, sin texto adicional.',
  ].join('\n');
}

export function buildMessageParams({ prompt, model, effort, repair }) {
  const content = [{ type: 'text', text: prompt }];
  if (repair) content.push({ type: 'text', text: buildRepairText(repair) });
  const params = {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    system: SYSTEM_PROMPT,
    output_config: { effort },
    messages: [{ role: 'user', content }],
  };
  if (SERVER_FALLBACK_MODELS.has(model)) {
    // Si el modelo declina por política, la API reintenta con el fallback que
    // corresponda dentro de la misma llamada.
    params.betas = [SERVER_FALLBACK_BETA];
    params.fallbacks = 'default';
  }
  return params;
}

function addUsage(total, usage) {
  return {
    inputTokens: (total?.inputTokens ?? 0) + (usage?.input_tokens ?? 0),
    outputTokens: (total?.outputTokens ?? 0) + (usage?.output_tokens ?? 0),
    calls: (total?.calls ?? 0) + 1,
  };
}

/**
 * Una llamada en streaming (una salida de decenas de miles de tokens no cabe
 * en una petición no-streaming sin riesgo de timeout HTTP). Corta por tiempo
 * con AbortController para cerrar el borrador antes que Vercel mate la función.
 */
export async function requestStoryText({ client, params, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const stream = client.beta.messages.stream(params, { signal: controller.signal });
    const message = await stream.finalMessage();
    const text = message.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('');
    return { text, stopReason: message.stop_reason, usage: message.usage, model: message.model };
  } catch (error) {
    if (controller.signal.aborted) {
      throw new StoryGenerationError(
        'La generación superó el tiempo disponible en el servidor. Vuelve a intentarlo o amplía ALAIA_AI_TIME_BUDGET_MS (requiere Vercel Pro).',
        { code: 'timeout' },
      );
    }
    throw toGenerationError(error);
  } finally {
    clearTimeout(timer);
  }
}

export function toGenerationError(error) {
  if (error instanceof StoryGenerationError) return error;
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return new StoryGenerationError('La API de Anthropic rechazó la clave configurada (ANTHROPIC_API_KEY).', { code: 'auth' });
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new StoryGenerationError('La API de Anthropic está limitando las peticiones. Espera un momento y vuelve a intentarlo.', { code: 'rate_limited' });
  }
  if (error instanceof Anthropic.BadRequestError || error instanceof Anthropic.NotFoundError) {
    return new StoryGenerationError('La API de Anthropic rechazó la petición (revisa ALAIA_AI_MODEL y ALAIA_AI_EFFORT).', { code: 'bad_request' });
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return new StoryGenerationError('No se pudo conectar con la API de Anthropic. Vuelve a intentarlo.', { code: 'connection' });
  }
  if (error instanceof Anthropic.APIError) {
    return new StoryGenerationError('La API de Anthropic falló. Vuelve a intentarlo en unos minutos.', { code: 'api_error' });
  }
  return new StoryGenerationError('No se pudo generar el borrador.', { code: 'generation_failed' });
}

/**
 * Pide el paquete y lo evalúa. Devuelve `{ storyPackage, issues, text, usage }`;
 * `issues` vacío ⇒ válido. Errores de red/API/negativa se lanzan.
 */
export async function generateAttempt({ client, prompt, settings, repair, extraIssues, timeoutMs }) {
  const params = buildMessageParams({ prompt, model: settings.model, effort: settings.effort, repair });
  const response = await requestStoryText({ client, params, timeoutMs });

  if (response.stopReason === 'refusal') {
    throw new StoryGenerationError('La IA declinó generar esta historia. Prueba con el prompt manual desde el correo.', {
      code: 'refusal',
    });
  }

  let storyPackage = null;
  let issues;
  try {
    storyPackage = extractJsonObject(response.text);
    issues = storyPackageIssues(storyPackage, { extraIssues });
  } catch (error) {
    if (!(error instanceof StoryGenerationError)) throw error;
    issues = error.issues.length ? [...error.issues] : [error.message];
  }
  if (response.stopReason === 'max_tokens') {
    issues = ['La respuesta se cortó por largo: el paquete debe ser más compacto.', ...issues];
  }
  return { storyPackage, issues, text: response.text, usage: response.usage, model: response.model };
}

// --- Borradores ------------------------------------------------------------

export function draftLeaseUntil(nowMs, settings) {
  return new Date(nowMs + settings.timeBudgetMs + LEASE_MARGIN_MS).toISOString();
}

export function isDraftStale(draft, nowMs = Date.now()) {
  if (draft?.status !== DRAFT_STATUSES.generating) return false;
  const lease = Date.parse(draft.leaseUntil ?? '');
  return !Number.isFinite(lease) || lease < nowMs;
}

/** Vista pública del borrador (sin el texto intermedio de la IA). */
export function publicDraft(draft, nowMs = Date.now()) {
  if (!draft) return null;
  const stale = isDraftStale(draft, nowMs);
  return {
    tripId: String(draft.tripId),
    status: stale ? DRAFT_STATUSES.failed : draft.status,
    phase: stale ? null : draft.phase ?? null,
    error: stale
      ? 'La generación no terminó dentro del límite de tiempo del servidor. Vuelve a intentarlo.'
      : draft.error ?? null,
    storyPackage: draft.storyPackage ?? null,
    issues: draft.issues ?? [],
    model: draft.model ?? null,
    usage: draft.usage ?? null,
    createdAt: draft.createdAt ?? null,
    updatedAt: draft.updatedAt ?? null,
  };
}

function logOutcome(tripId, draftUpdate) {
  console.info('[storyGeneration] paso terminado', {
    tripId: String(tripId),
    status: draftUpdate.status,
    phase: draftUpdate.phase ?? null,
    model: draftUpdate.model ?? null,
    issues: draftUpdate.issues?.length ?? 0,
    usage: draftUpdate.usage ?? null,
  });
}

/**
 * Ejecuta un paso de generación sobre un borrador ya marcado `generating`.
 * `phase` = initial (primer intento) o repair (ronda de reparación pendiente).
 * Devuelve el `$set` final que se escribió (también lo persiste con `save`).
 */
export async function runGenerationStep({
  draft,
  prompt,
  settings,
  client,
  extraIssues,
  save,
  now = () => Date.now(),
}) {
  const startedAt = now();
  const deadline = startedAt + settings.timeBudgetMs;
  let usage = draft.usage ?? null;
  let phase = draft.phase === DRAFT_PHASES.repairPending ? DRAFT_PHASES.repair : DRAFT_PHASES.initial;
  let repair = phase === DRAFT_PHASES.repair ? { previousText: draft.lastOutput ?? '', issues: draft.issues ?? [] } : null;
  let lastPackage = draft.storyPackage ?? null;
  let modelUsed = draft.model ?? settings.model;

  const finish = async (update) => {
    const full = { ...update, usage, model: modelUsed, updatedAt: new Date(now()).toISOString() };
    await save(full);
    logOutcome(draft.tripId, full);
    return full;
  };

  try {
    for (;;) {
      const attempt = await generateAttempt({
        client,
        prompt,
        settings,
        repair,
        extraIssues,
        timeoutMs: deadline - now(),
      });
      usage = addUsage(usage, attempt.usage);
      modelUsed = attempt.model ?? modelUsed;
      lastPackage = attempt.storyPackage ?? lastPackage;

      if (attempt.issues.length === 0) {
        return finish({
          status: DRAFT_STATUSES.ready,
          phase: null,
          storyPackage: attempt.storyPackage,
          issues: [],
          error: null,
          lastOutput: null,
        });
      }
      if (phase === DRAFT_PHASES.repair) {
        return finish({
          status: DRAFT_STATUSES.failed,
          phase: null,
          storyPackage: lastPackage,
          issues: attempt.issues,
          error: 'El borrador no pasó la validación ni después de una ronda de corrección.',
          lastOutput: null,
        });
      }
      // Primer intento inválido: una (y solo una) ronda de reparación.
      repair = { previousText: attempt.text, issues: attempt.issues };
      if (deadline - now() < MIN_REPAIR_WINDOW_MS) {
        return finish({
          status: DRAFT_STATUSES.generating,
          phase: DRAFT_PHASES.repairPending,
          storyPackage: lastPackage,
          issues: attempt.issues,
          error: null,
          lastOutput: attempt.text,
          leaseUntil: draftLeaseUntil(now(), settings),
        });
      }
      phase = DRAFT_PHASES.repair;
      await save({ phase, issues: attempt.issues, updatedAt: new Date(now()).toISOString() });
    }
  } catch (error) {
    const failure = toGenerationError(error);
    console.warn('[storyGeneration] falló un paso', { tripId: String(draft.tripId), code: failure.code });
    return finish({
      status: DRAFT_STATUSES.failed,
      phase: null,
      storyPackage: lastPackage,
      issues: failure.issues,
      error: failure.message,
      lastOutput: null,
    });
  }
}
