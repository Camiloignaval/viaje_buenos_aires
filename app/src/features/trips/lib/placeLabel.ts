// Compara nombres de lugares ignorando mayúsculas, tildes y espacios extra:
// "Lisboa" y "lisboa", "Bogotá" y "Bogota" son el mismo nombre.
function normalizePlaceName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function isSamePlaceName(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return normalizePlaceName(a) === normalizePlaceName(b);
}

/**
 * "Ciudad, Región, País" sin repeticiones: omite la región cuando se llama
 * igual que la ciudad (evita "Lisboa, Lisboa, Portugal") o que el país.
 */
export function formatPlaceLabel(
  cityName: string | null | undefined,
  adminName?: string | null,
  countryName?: string | null,
): string {
  const parts: string[] = [];
  if (cityName?.trim()) parts.push(cityName.trim());
  if (adminName?.trim() && !isSamePlaceName(adminName, cityName) && !isSamePlaceName(adminName, countryName)) {
    parts.push(adminName.trim());
  }
  if (countryName?.trim() && !isSamePlaceName(countryName, cityName)) parts.push(countryName.trim());
  return parts.join(", ");
}
