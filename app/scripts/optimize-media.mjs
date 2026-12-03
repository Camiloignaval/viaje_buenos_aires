// Recomprime las fotos editoriales para que la historia cargue rápido en un
// celular con datos móviles (en Buenos Aires, roaming). Uso:
//
//   node scripts/optimize-media.mjs [carpeta ...]
//
// Por defecto procesa public/content/stories. Para cada JPG:
//   - respeta la orientación EXIF y la aplica al píxel;
//   - limita el lado mayor a MAX_EDGE (suficiente para pantallas retina);
//   - recomprime con mozjpeg progresivo;
//   - descarta metadatos (incluida la ubicación GPS de la cámara);
//   - solo sobrescribe si el resultado pesa menos que el original.
// Es idempotente: correrlo dos veces no degrada las fotos ya optimizadas.
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, extname, relative } from "node:path";
import sharp from "sharp";

const MAX_EDGE = 2000;
const QUALITY = 80;
const DEFAULT_DIRS = ["public/content/stories"];

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if ([".jpg", ".jpeg"].includes(extname(entry.name).toLowerCase())) yield full;
  }
}

const kb = (bytes) => `${Math.round(bytes / 1024)} KB`;

const dirs = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_DIRS;
let before = 0;
let after = 0;

for (const dir of dirs) {
  for await (const file of walk(dir)) {
    const original = await readFile(file);
    const optimized = await sharp(original)
      .rotate()
      .resize({ width: MAX_EDGE, height: MAX_EDGE, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: QUALITY, mozjpeg: true, progressive: true })
      .toBuffer();

    before += original.length;
    if (optimized.length < original.length * 0.95) {
      await writeFile(file, optimized);
      after += optimized.length;
      console.log(`${relative(process.cwd(), file)}: ${kb(original.length)} → ${kb(optimized.length)}`);
    } else {
      after += original.length;
    }
  }
}

console.log(`\nTotal: ${kb(before)} → ${kb(after)} (${Math.round((1 - after / before) * 100)}% menos)`);
