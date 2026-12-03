// Herramienta interna: valida/exporta y, con permisos de admin, publica una
// historia en un viaje (POST /api/admin/trips/:tripId/story) sin redesplegar.
import { loadStoryPackage, StoryPackageValidationError } from '../story/storyPackage/storyPackage.js';
import {
  ADMIN_TOKEN_STORAGE_KEY,
  StudioApiError,
  getTripBrief,
  listPendingTrips,
  publishTripStory,
  tripOptionLabel,
} from './studioApi.js';
import { mountStudioAi } from './studioAi.js';
import { mountStudioMedia } from './studioMedia.js';
import { mountStudioRoutes } from './studioRoutes.js';

const fileInput = document.getElementById('file-input');
const jsonInput = document.getElementById('json-input');
const validateButton = document.getElementById('publish-button');
const errorMessage = document.getElementById('error-message');
const resultEl = document.getElementById('result');
const fileNameOutput = document.getElementById('link-output');
const downloadButton = document.getElementById('copy-button');
let validatedJson = '';

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (file) jsonInput.value = await file.text();
});

function showError(message) {
  errorMessage.textContent = message;
  resultEl.classList.remove('visible');
}

validateButton.addEventListener('click', () => {
  errorMessage.textContent = '';
  resultEl.classList.remove('visible');
  try {
    const storyPackage = loadStoryPackage(JSON.parse(jsonInput.value));
    validatedJson = `${JSON.stringify(storyPackage, null, 2)}\n`;
    fileNameOutput.value = `${storyPackage.storyId}.json`;
    resultEl.classList.add('visible');
  } catch (error) {
    if (error instanceof SyntaxError) return showError('El JSON no es válido — revisá que esté completo y bien formado.');
    if (error instanceof StoryPackageValidationError) return showError(error.message);
    throw error;
  }
});

downloadButton.addEventListener('click', () => {
  if (!validatedJson) return;
  const url = URL.createObjectURL(new Blob([validatedJson], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileNameOutput.value;
  anchor.click();
  URL.revokeObjectURL(url);
});

// --- Publicar en un viaje ---------------------------------------------------

const tokenInput = document.getElementById('admin-token');
const loadTripsButton = document.getElementById('load-trips-button');
const tripSelect = document.getElementById('trip-select');
const tripIdInput = document.getElementById('trip-id');
const copyPromptButton = document.getElementById('copy-prompt-button');
const promptOutput = document.getElementById('prompt-output');
const publishTripButton = document.getElementById('publish-trip-button');
const publishStatus = document.getElementById('publish-status');
const publishError = document.getElementById('publish-error');
const publishIssues = document.getElementById('publish-issues');

function readStoredToken() {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function storeToken(value) {
  try {
    if (value) sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, value);
    else sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
  } catch {
    // sessionStorage puede no estar disponible (modo privado): el token sigue en el input.
  }
}

tokenInput.value = readStoredToken();
tokenInput.addEventListener('change', () => storeToken(tokenInput.value.trim()));

function requestOptions() {
  return { token: tokenInput.value.trim() };
}

function resetPublishMessages() {
  publishStatus.textContent = '';
  publishError.textContent = '';
  publishIssues.replaceChildren();
}

function showPublishError(message, issues = []) {
  publishError.textContent = message;
  publishIssues.replaceChildren(
    ...issues.map((issue) => {
      const item = document.createElement('li');
      item.textContent = issue;
      return item;
    }),
  );
}

function currentTripId() {
  return tripIdInput.value.trim();
}

tripSelect.addEventListener('change', () => {
  if (tripSelect.value) tripIdInput.value = tripSelect.value;
});

loadTripsButton.addEventListener('click', async () => {
  resetPublishMessages();
  try {
    const { trips } = await listPendingTrips(requestOptions());
    tripSelect.replaceChildren(
      new Option(trips.length ? '— Elegir un viaje —' : 'No hay viajes esperando su historia', ''),
      ...trips.map((trip) => new Option(tripOptionLabel(trip), trip.id)),
    );
    publishStatus.textContent = `${trips.length} viaje(s) esperando su historia.`;
  } catch (error) {
    showPublishError(error instanceof StudioApiError ? error.message : 'No se pudo cargar la lista de viajes.');
  }
});

copyPromptButton.addEventListener('click', async () => {
  resetPublishMessages();
  const tripId = currentTripId();
  if (!tripId) return showPublishError('Indica el Trip ID primero.');
  try {
    const { prompt } = await getTripBrief(tripId, requestOptions());
    promptOutput.value = prompt;
    try {
      await navigator.clipboard.writeText(prompt);
      publishStatus.textContent = 'Prompt copiado. Pégalo en Claude o ChatGPT.';
    } catch {
      promptOutput.select();
      publishStatus.textContent = 'Prompt listo abajo: cópialo manualmente.';
    }
  } catch (error) {
    showPublishError(error instanceof StudioApiError ? error.message : 'No se pudo obtener el prompt.');
  }
});

publishTripButton.addEventListener('click', async () => {
  resetPublishMessages();
  const tripId = currentTripId();
  if (!tripId) return showPublishError('Indica el Trip ID primero.');

  let storyPackage;
  try {
    storyPackage = loadStoryPackage(JSON.parse(jsonInput.value));
  } catch (error) {
    if (error instanceof SyntaxError) return showPublishError('El JSON no es válido — revisa que esté completo y bien formado.');
    if (error instanceof StoryPackageValidationError) {
      return showPublishError('El Story Package no cumple el contrato:', error.issues);
    }
    throw error;
  }

  publishTripButton.disabled = true;
  try {
    const result = await publishTripStory(tripId, storyPackage, requestOptions());
    publishStatus.textContent = result.notifications?.success
      ? `Publicada como ${result.catalogId}. Avisamos por correo a los viajeros.`
      : `Publicada como ${result.catalogId}. El aviso por correo no se pudo confirmar.`;
  } catch (error) {
    if (error instanceof StudioApiError) showPublishError(error.message, error.issues);
    else showPublishError('No se pudo publicar la historia.');
  } finally {
    publishTripButton.disabled = false;
  }
});

// --- Borrador con IA y fotos (se montan al final: el cambio de viaje ya copió el id) ---
mountStudioAi({
  root: document.getElementById('ai-panel'),
  tripIdInput,
  tripSelect,
  jsonInput,
  getRequestOptions: requestOptions,
});
mountStudioMedia({
  root: document.getElementById('media-panel'),
  jsonInput,
  tripIdInput,
  getRequestOptions: requestOptions,
});
mountStudioRoutes({
  root: document.getElementById('routes-panel'),
  jsonInput,
  getToken: () => tokenInput.value.trim(),
  getTripId: currentTripId,
});
