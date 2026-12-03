// Reduce una foto de cámara (5–12 MB) antes de guardarla en el teléfono y de
// subirla. Así entra en el límite de ~4,5 MB por request de Vercel (las fotos
// viajan en base64 dentro del sync) y no se llena el espacio del dispositivo.
// Si el navegador no puede decodificarla (HEIC sin soporte, jsdom en tests…),
// se devuelve el archivo original: nunca se pierde una foto por comprimirla.

export const PHOTO_MAX_EDGE = 2000;
export const PHOTO_QUALITY = 0.82;
/** Por debajo de este tamaño no vale la pena recomprimir. */
const SKIP_BELOW_BYTES = 600 * 1024;

export async function compressPhoto(blob: Blob): Promise<Blob> {
  if (!blob.type.startsWith("image/") || blob.type === "image/gif") return blob;
  if (blob.size < SKIP_BELOW_BYTES) return blob;
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return blob;

  try {
    // imageOrientation "from-image" respeta la rotación EXIF de la cámara.
    const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
    const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) {
      bitmap.close();
      return blob;
    }
    context.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const compressed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY),
    );
    return compressed && compressed.size < blob.size ? compressed : blob;
  } catch {
    return blob;
  }
}
