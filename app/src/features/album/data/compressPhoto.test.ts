import { describe, expect, it } from "vitest";
import { compressPhoto } from "./compressPhoto";

describe("compressPhoto", () => {
  it("deja intactos los archivos que no son imagen", async () => {
    const blob = new Blob(["hola"], { type: "text/plain" });
    expect(await compressPhoto(blob)).toBe(blob);
  });

  it("no recomprime fotos pequeñas", async () => {
    const blob = new Blob([new Uint8Array(10_000)], { type: "image/jpeg" });
    expect(await compressPhoto(blob)).toBe(blob);
  });

  it("si el navegador no puede decodificar, conserva la foto original", async () => {
    // jsdom no implementa createImageBitmap: nunca se pierde la foto.
    const blob = new Blob([new Uint8Array(2_000_000)], { type: "image/jpeg" });
    expect(await compressPhoto(blob)).toBe(blob);
  });
});
