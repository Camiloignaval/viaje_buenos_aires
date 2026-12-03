import assert from 'node:assert/strict';
import test from 'node:test';
import Anthropic from '@anthropic-ai/sdk';
import { buildPlatformConfig } from './platformConfig.js';
import {
  DRAFT_PHASES,
  DRAFT_STATUSES,
  MIN_REPAIR_WINDOW_MS,
  StoryGenerationError,
  aiGenerationAvailability,
  buildMessageParams,
  extractJsonObject,
  isDraftStale,
  publicDraft,
  resolveAiSettings,
  runGenerationStep,
  toGenerationError,
} from './storyGeneration.js';

function validPackage(overrides = {}) {
  return {
    storyId: 'story-abc',
    schemaVersion: '1.4',
    metadata: { destination: 'Lisboa', title: 'Lisboa, 2027', travelDates: { start: '2027-03-01', end: '2027-03-02' }, language: 'es' },
    storyMood: { primary: 'calm' },
    unlockRulesDefault: { requiresDateReached: true },
    chapters: [{ id: 'chapter-1', order: 1, title: 'Llegar' }],
    baseCopy: { welcomeMessage: 'Hola' },
    ...overrides,
  };
}

/** Cliente Anthropic falso: devuelve las respuestas en orden y guarda los params. */
function fakeClient(responses) {
  const calls = [];
  return {
    calls,
    beta: {
      messages: {
        stream(params, options) {
          calls.push({ params, options });
          const next = responses.shift();
          return {
            async finalMessage() {
              if (next instanceof Error) throw next;
              return {
                model: params.model,
                stop_reason: next.stopReason ?? 'end_turn',
                usage: { input_tokens: 100, output_tokens: 50 },
                content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: next.text }],
              };
            },
          };
        },
      },
    },
  };
}

const settings = { model: 'claude-sonnet-5-5', effort: 'medium', timeBudgetMs: 270_000 };

function stepHarness(responses, { draft = {}, extraIssues, clockStep = 0 } = {}) {
  const saves = [];
  let current = 1_000_000;
  const client = fakeClient(responses);
  const run = () =>
    runGenerationStep({
      draft: { tripId: 'trip-1', status: DRAFT_STATUSES.generating, phase: DRAFT_PHASES.initial, ...draft },
      prompt: 'PROMPT',
      settings,
      client,
      extraIssues,
      save: async (update) => saves.push(update),
      now: () => (current += clockStep),
    });
  return { run, saves, client };
}

test('aiGenerationAvailability exige el flag y la clave, con mensajes en español', () => {
  const off = aiGenerationAvailability(buildPlatformConfig({ ANTHROPIC_API_KEY: 'sk-test' }));
  assert.equal(off.available, false);
  assert.equal(off.status, 503);
  assert.match(off.error, /ENABLE_AI_GENERATION/);

  const noKey = aiGenerationAvailability(buildPlatformConfig({ ENABLE_AI_GENERATION: 'true' }));
  assert.equal(noKey.available, false);
  assert.match(noKey.error, /ANTHROPIC_API_KEY/);

  const on = aiGenerationAvailability(buildPlatformConfig({ ENABLE_AI_GENERATION: 'true', ANTHROPIC_API_KEY: 'sk-test' }));
  assert.equal(on.available, true);
});

test('la config nunca expone la clave de Anthropic', () => {
  const config = buildPlatformConfig({ ANTHROPIC_API_KEY: 'sk-secret-value' });
  assert.equal(JSON.stringify(config).includes('sk-secret-value'), false);
  assert.equal(config.ai.hasAnthropicApiKey, true);
});

test('resolveAiSettings usa Sonnet 5.5 por defecto y permite override por env', () => {
  assert.equal(resolveAiSettings(buildPlatformConfig({})).model, 'claude-sonnet-5-5');
  const custom = resolveAiSettings(buildPlatformConfig({ ALAIA_AI_MODEL: 'claude-opus-5-5', ALAIA_AI_EFFORT: 'nope', ALAIA_AI_TIME_BUDGET_MS: '700000' }));
  assert.equal(custom.model, 'claude-opus-5-5');
  assert.equal(custom.effort, 'medium');
  assert.equal(custom.timeBudgetMs, 700000);
});

test('extractJsonObject tolera fences, texto alrededor y llaves dentro de strings', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonObject('Aquí va:\n```json\n{"a":"}{"}\n```\nListo'), { a: '}{' });
  assert.deepEqual(extractJsonObject('Claro. {"a":{"b":"x \\" }"}} gracias'), { a: { b: 'x " }' } });
  assert.throws(() => extractJsonObject('sin json'), StoryGenerationError);
  assert.throws(() => extractJsonObject('{"a":'), StoryGenerationError);
  assert.throws(() => extractJsonObject(''), StoryGenerationError);
});

test('buildMessageParams pide JSON con streaming-friendly max_tokens y fallback por defecto', () => {
  const params = buildMessageParams({ prompt: 'P', model: 'claude-sonnet-5-5', effort: 'medium' });
  assert.equal(params.max_tokens, 64000);
  assert.deepEqual(params.output_config, { effort: 'medium' });
  assert.equal(params.fallbacks, 'default');
  assert.deepEqual(params.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(params.messages.length, 1);
  assert.equal('thinking' in params, false);

  const repair = buildMessageParams({ prompt: 'P', model: 'claude-haiku-5-5', effort: 'low', repair: { previousText: '{"x":1}', issues: ['falta y'] } });
  assert.equal(repair.fallbacks, undefined);
  assert.equal(repair.messages[0].content.length, 2);
  assert.match(repair.messages[0].content[1].text, /falta y/);
  assert.match(repair.messages[0].content[1].text, /\{"x":1\}/);
});

test('runGenerationStep deja el borrador ready con un JSON válido a la primera', async () => {
  const { run, saves, client } = stepHarness([{ text: JSON.stringify(validPackage()) }]);
  const result = await run();
  assert.equal(result.status, DRAFT_STATUSES.ready);
  assert.equal(result.storyPackage.storyId, 'story-abc');
  assert.deepEqual(result.usage, { inputTokens: 100, outputTokens: 50, calls: 1 });
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].params.messages[0].content[0].text, 'PROMPT');
  assert.ok(client.calls[0].options.signal instanceof AbortSignal);
  assert.equal(saves.at(-1).status, DRAFT_STATUSES.ready);
});

test('runGenerationStep hace UNA ronda de reparación con los problemas del validador', async () => {
  const broken = validPackage({ chapters: [] });
  const { run, client } = stepHarness([{ text: JSON.stringify(broken) }, { text: JSON.stringify(validPackage()) }]);
  const result = await run();
  assert.equal(result.status, DRAFT_STATUSES.ready);
  assert.equal(client.calls.length, 2);
  const repairText = client.calls[1].params.messages[0].content[1].text;
  assert.match(repairText, /chapters: debe contener al menos un capítulo/);
  assert.equal(result.usage.calls, 2);
});

test('runGenerationStep falla con los issues si la reparación tampoco valida', async () => {
  const broken = JSON.stringify(validPackage({ chapters: [] }));
  const { run, client } = stepHarness([{ text: broken }, { text: broken }]);
  const result = await run();
  assert.equal(result.status, DRAFT_STATUSES.failed);
  assert.equal(client.calls.length, 2);
  assert.ok(result.issues.some((issue) => issue.startsWith('chapters')));
  assert.ok(result.storyPackage, 'conserva el último intento para corregir a mano');
});

test('runGenerationStep aplica las validaciones extra (compatibilidad con el viaje)', async () => {
  const { run } = stepHarness([{ text: JSON.stringify(validPackage()) }, { text: JSON.stringify(validPackage()) }], {
    extraIssues: () => ['storyId: debe ser "story-xyz".'],
  });
  const result = await run();
  assert.equal(result.status, DRAFT_STATUSES.failed);
  assert.deepEqual(result.issues, ['storyId: debe ser "story-xyz".']);
});

test('runGenerationStep deja la reparación pendiente si no queda tiempo en la invocación', async () => {
  const broken = JSON.stringify(validPackage({ chapters: [] }));
  const { run, client } = stepHarness([{ text: broken }], { clockStep: settings.timeBudgetMs - MIN_REPAIR_WINDOW_MS + 1 });
  const result = await run();
  assert.equal(result.status, DRAFT_STATUSES.generating);
  assert.equal(result.phase, DRAFT_PHASES.repairPending);
  assert.equal(result.lastOutput, broken);
  assert.equal(client.calls.length, 1);

  // La siguiente invocación retoma con la reparación.
  const second = stepHarness([{ text: JSON.stringify(validPackage()) }], {
    draft: { phase: DRAFT_PHASES.repairPending, lastOutput: broken, issues: result.issues, usage: result.usage },
  });
  const final = await second.run();
  assert.equal(final.status, DRAFT_STATUSES.ready);
  assert.match(second.client.calls[0].params.messages[0].content[1].text, /entrega_anterior/);
  assert.equal(final.usage.calls, 2);
});

test('runGenerationStep convierte negativas y errores de API en failed sin filtrar detalles', async () => {
  const refused = await stepHarness([{ text: '', stopReason: 'refusal' }]).run();
  assert.equal(refused.status, DRAFT_STATUSES.failed);
  assert.match(refused.error, /declinó/);

  const apiError = Anthropic.APIError.generate(429, { error: { message: 'slow down' } }, 'slow down', new Headers());
  const limited = await stepHarness([apiError]).run();
  assert.equal(limited.status, DRAFT_STATUSES.failed);
  assert.match(limited.error, /limitando/);

  const unknown = await stepHarness([new Error('boom con datos privados')]).run();
  assert.equal(unknown.error, 'No se pudo generar el borrador.');
});

test('toGenerationError mapea errores tipados del SDK', () => {
  const auth = Anthropic.APIError.generate(401, { error: {} }, 'nope', new Headers());
  assert.equal(toGenerationError(auth).code, 'auth');
  const bad = Anthropic.APIError.generate(400, { error: {} }, 'nope', new Headers());
  assert.equal(toGenerationError(bad).code, 'bad_request');
  const server = Anthropic.APIError.generate(500, { error: {} }, 'nope', new Headers());
  assert.equal(toGenerationError(server).code, 'api_error');
});

test('publicDraft oculta lastOutput y marca como failed un borrador huérfano', () => {
  const draft = {
    tripId: 'abc',
    status: DRAFT_STATUSES.generating,
    phase: DRAFT_PHASES.initial,
    lastOutput: 'secreto',
    leaseUntil: new Date(1_000).toISOString(),
  };
  assert.equal(isDraftStale(draft, 500), false);
  assert.equal(isDraftStale(draft, 2_000), true);
  const stale = publicDraft(draft, 2_000);
  assert.equal(stale.status, DRAFT_STATUSES.failed);
  assert.match(stale.error, /límite de tiempo/);
  assert.equal('lastOutput' in stale, false);
  assert.equal(publicDraft(null), null);
});
