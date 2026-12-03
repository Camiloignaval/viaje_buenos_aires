// Alaia Studio — fotos de historias nuevas.
// Lista los espacios de imagen que la app realmente lee del Story Package:
//   - portada:            assets.heroImage                (Cover.tsx)
//   - héroe de cada día:  chapters[i].assets.heroImage    (heroImageForChapter)
//   - foto de actividad:  chapters[i].activities[j].image (ChapterSections.tsx)
// Sube la imagen elegida a Cloudinary (POST /api/admin/media-upload) y escribe
// la URL https en ese campo del JSON del editor.
//
// La parte pura (espacios, escritura, validación) no toca el DOM: testeable en node.

import { StudioApiError, adminRequest } from './studioApi.js';

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_IMAGE_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
export const UPLOAD_MAX_DIMENSION = 2000;
// El body de una función de Vercel admite ~4,5 MB; en base64 eso son ~3,3 MB.
export const UPLOAD_TARGET_BYTES = 3 * 1024 * 1024;

/** Espacios de imagen del paquete, en orden de lectura. */
export function listImageSlots(storyPackage, { includeActivities = false } = {}) {
  const slots = [{ key: 'cover', label: 'Portada de la historia', current: storyPackage?.assets?.heroImage ?? null }];
  (storyPackage?.chapters ?? []).forEach((chapter, chapterIndex) => {
    const dayLabel = `Día ${chapter.order ?? chapterIndex + 1}${chapter.title ? ` — ${chapter.title}` : ''}`;
    slots.push({ key: `chapter:${chapterIndex}`, label: `${dayLabel} (imagen principal)`, current: chapter.assets?.heroImage ?? null });
    if (!includeActivities) return;
    (chapter.activities ?? []).forEach((activity, activityIndex) => {
      slots.push({
        key: `activity:${chapterIndex}:${activityIndex}`,
        label: `${dayLabel} · ${activity.title ?? activity.id ?? `actividad ${activityIndex + 1}`}`,
        current: activity.image ?? null,
      });
    });
  });
  return slots;
}

/** Devuelve una copia del paquete con `url` escrita en el espacio indicado. */
export function setImageAtSlot(storyPackage, slotKey, url) {
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) throw new Error('La URL de la imagen debe ser https.');
  const next = structuredClone(storyPackage);
  const [kind, chapterPart, activityPart] = String(slotKey).split(':');
  if (!['cover', 'chapter', 'activity'].includes(kind)) throw new Error(`Espacio de imagen desconocido: ${slotKey}.`);
  if (kind === 'cover') {
    next.assets = { ...(next.assets ?? {}), heroImage: url };
    return next;
  }
  const chapter = next.chapters?.[Number(chapterPart)];
  if (!chapter) throw new Error(`No existe el capítulo del espacio ${slotKey}.`);
  if (kind === 'chapter') {
    chapter.assets = { ...(chapter.assets ?? {}), heroImage: url };
    return next;
  }
  const activity = chapter.activities?.[Number(activityPart)];
  if (!activity) throw new Error(`No existe la actividad del espacio ${slotKey}.`);
  activity.image = url;
  return next;
}

/** Mensaje de error en español, o null si el archivo sirve. */
export function validateImageFile(file) {
  if (!file) return 'Elige una imagen.';
  if (!ALLOWED_IMAGE_TYPES.includes(file.type)) return 'Solo se aceptan imágenes JPG, PNG o WebP.';
  if (file.size > MAX_IMAGE_BYTES) return 'La imagen supera los 10 MB.';
  return null;
}

/** Dimensiones para caber en un cuadrado de `max` px sin agrandar. */
export function fitWithin(width, height, max = UPLOAD_MAX_DIMENSION) {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export function uploadStoryImage({ tripId, dataUrl, requestOptions }) {
  return adminRequest('/api/admin/media-upload', {
    ...requestOptions,
    method: 'POST',
    body: { tripId, image: dataUrl },
  });
}

// --- Navegador ---------------------------------------------------------------

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * Reduce la imagen a ≤ 2000 px y la recomprime hasta que quepa en el body de
 * la función. Cloudinary vuelve a acotarla y optimizarla del lado servidor.
 */
export async function prepareImageForUpload(file) {
  const bitmap = await createImageBitmap(file);
  const size = fitWithin(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close?.();
  for (const quality of [0.9, 0.82, 0.72, 0.6]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= UPLOAD_TARGET_BYTES) return readAsDataUrl(blob);
  }
  throw new Error('No se pudo reducir la imagen lo suficiente para subirla.');
}

function element(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children);
  return node;
}

/** Monta el panel de fotos en `root`, trabajando sobre el JSON de `jsonInput`. */
export function mountStudioMedia({ root, jsonInput, tripIdInput, getRequestOptions }) {
  const showButton = element('button', { type: 'button', textContent: 'Ver espacios de imagen' });
  const activitiesToggle = element('input', { type: 'checkbox' });
  const status = element('p', { className: 'success' });
  const error = element('p', { className: 'error' });
  const list = element('ul', { className: 'media-slots' });

  root.append(
    element('legend', { textContent: 'Fotos de la historia' }),
    element('p', {
      className: 'hint',
      textContent:
        'Las historias nuevas no traen fotos. Sube la portada y una imagen principal por día (JPG, PNG o WebP, hasta 10 MB). La URL se escribe en el JSON del editor; después valida y publica.',
    }),
    element('label', {}, [activitiesToggle, ' Incluir fotos por actividad']),
    element('p', {}, [showButton]),
    status,
    error,
    list,
  );

  function readPackage() {
    try {
      return JSON.parse(jsonInput.value);
    } catch {
      return null;
    }
  }

  function render() {
    error.textContent = '';
    const storyPackage = readPackage();
    if (!storyPackage) {
      list.replaceChildren();
      error.textContent = 'Primero carga un Story Package válido en el editor.';
      return;
    }
    const slots = listImageSlots(storyPackage, { includeActivities: activitiesToggle.checked });
    list.replaceChildren(...slots.map(renderSlot));
  }

  function renderSlot(slot) {
    const input = element('input', { type: 'file', accept: ALLOWED_IMAGE_TYPES.join(',') });
    const preview = slot.current
      ? element('a', { href: slot.current, target: '_blank', rel: 'noopener', textContent: 'ver actual' })
      : element('span', { className: 'hint', textContent: 'sin imagen' });
    input.addEventListener('change', () => upload(slot, input.files?.[0], input));
    return element('li', {}, [element('strong', { textContent: slot.label }), ' · ', preview, element('br'), input]);
  }

  async function upload(slot, file, input) {
    status.textContent = '';
    error.textContent = '';
    const invalid = validateImageFile(file);
    if (invalid) {
      error.textContent = invalid;
      return;
    }
    const tripId = tripIdInput.value.trim();
    if (!tripId) {
      error.textContent = 'Indica el Trip ID primero.';
      return;
    }
    input.disabled = true;
    status.textContent = `Subiendo "${slot.label}"…`;
    try {
      const dataUrl = await prepareImageForUpload(file);
      const { url } = await uploadStoryImage({ tripId, dataUrl, requestOptions: getRequestOptions() });
      const current = readPackage();
      if (!current) throw new Error('El JSON del editor cambió y ya no es válido.');
      jsonInput.value = `${JSON.stringify(setImageAtSlot(current, slot.key, url), null, 2)}\n`;
      jsonInput.dispatchEvent(new Event('input', { bubbles: true }));
      status.textContent = `Imagen lista en "${slot.label}". Recuerda validar y publicar.`;
      render();
    } catch (failure) {
      status.textContent = '';
      error.textContent = failure instanceof StudioApiError || failure instanceof Error ? failure.message : 'No se pudo subir la imagen.';
    } finally {
      input.disabled = false;
    }
  }

  showButton.addEventListener('click', render);
  activitiesToggle.addEventListener('change', () => {
    if (list.childElementCount) render();
  });
  return { render };
}
