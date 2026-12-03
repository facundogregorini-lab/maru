import { fold } from "./identity";
import { PRIORITY_INTEREST } from "./match/score";
import type { Priority } from "./types";

/**
 * Lo mejor de Match en el Radar (pedido del dueño, 03/12/2026). Las búsquedas de Match de empresas que la persona
 * no sigue entran como P3: el puntaje que se muestra es el de Match con el criterio «Interés por la empresa» del
 * Radar puesto en P3 (40/100), con el peso que la persona le dio en Automatización. Puro y sin red.
 */

export const MATCH_DEFAULT_PRIORITY: Priority = "P3";

/** Nombre de empresa comparable: sin mayúsculas, acentos, signos, espacios ni formas societarias. */
export function companyKey(name: string): string {
  return fold(name)
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\b(inc|llc|ltd|ltda|sa|s a|srl|corp|corporation|co|company|gmbh|bv|plc|group|holdings?)\b/g, " ")
    .replace(/\s+/g, "");
}

/** Puntaje del Radar para una búsqueda de Match: el interés por la empresa entra con la prioridad dada. */
export function radarScore(matchScore: number, priority: Priority | null, interestWeight: number): number {
  const w = Math.max(0, Math.min(100, interestWeight)) / 100;
  const interest = PRIORITY_INTEREST[String(priority)] ?? PRIORITY_INTEREST.null;
  return Math.round((1 - w) * matchScore + w * interest);
}

/** Las empresas que la persona sigue, por nombre y alias, para no repetirlas en la pestaña Match. */
export function followedKeys(companies: { name: string; aliases?: string[] }[]): Set<string> {
  const out = new Set<string>();
  for (const c of companies) for (const n of [c.name, ...(c.aliases ?? [])]) {
    const k = companyKey(n);
    if (k) out.add(k);
  }
  return out;
}

export function isFollowed(company: string, keys: Set<string>): boolean {
  const k = companyKey(company);
  return !!k && keys.has(k);
}
