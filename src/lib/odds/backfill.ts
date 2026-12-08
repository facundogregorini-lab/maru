import type { RankedItem } from "../match/ranking";
import type { TrackItem } from "../tracker";

/**
 * Tarjetas guardadas antes de la estimación de entrevista: no tienen encaje. Las que vinieron de Match (su id es el
 * del inventario) se vuelven a puntuar con el mismo ranking por reglas, sin IA, como si estuvieran guardadas.
 * Las demás (link pegado en Postular, Radar viejo) no tienen de dónde sacarlo.
 */

/** Id del inventario de Match (el mismo criterio que usa el tablero para buscar el texto del aviso). */
export const isInventoryId = (id: string) => /^[a-f0-9]{6,40}$/.test(id);

/** Cómo está el encaje de una tarjeta que no lo tiene, para explicarlo en el módulo. */
export type FitHint = "midiendo" | "sin_perfil" | "no_esta" | "sin_origen";

export const ATTEMPTS_KEY = "maru:tracker:encaje:v1";
/** Una búsqueda que no apareció se vuelve a probar a la semana (el inventario cambia). */
export const RETRY_MS = 7 * 24 * 60 * 60 * 1000;

export type Attempts = Record<string, { at: number; found: boolean }>;

/** Tarjetas sin encaje que vale la pena pedir ahora: activas, de Match y sin un intento reciente. */
export function pendingFit(items: TrackItem[], attempts: Attempts, now: number): TrackItem[] {
  return items.filter((it) => {
    if (it.fit || !isInventoryId(it.id)) return false;
    if (it.status !== "guardada" && it.status !== "postulada") return false;
    const a = attempts[it.id];
    return !a || (!a.found && now - a.at > RETRY_MS);
  });
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * Une cada tarjeta con su búsqueda del ranking: por id y, si el inventario agrupó copias (el id devuelto es el del
 * representante), por puesto y empresa.
 */
export function matchBack(cards: TrackItem[], saved: RankedItem[]): Map<string, RankedItem> {
  const out = new Map<string, RankedItem>();
  const used = new Set<string>();
  for (const c of cards) {
    const byId = saved.find((s) => s.id === c.id);
    if (byId) {
      out.set(c.id, byId);
      used.add(byId.id);
    }
  }
  for (const c of cards) {
    if (out.has(c.id) || !c.title || !c.company) continue;
    const key = `${fold(c.title)}|${fold(c.company)}`;
    const hit = saved.find((s) => !used.has(s.id) && `${fold(s.title)}|${fold(s.company)}` === key);
    if (hit) {
      out.set(c.id, hit);
      used.add(hit.id);
    }
  }
  return out;
}

/** El texto que explica por qué una tarjeta no tiene estimación. */
export function hintFor(it: TrackItem, state: { hasProfile: boolean; running: boolean; attempts: Attempts }): FitHint | undefined {
  if (it.fit) return undefined;
  if (!isInventoryId(it.id)) return "sin_origen";
  if (!state.hasProfile) return "sin_perfil";
  if (state.attempts[it.id]?.found === false) return "no_esta";
  return state.running ? "midiendo" : undefined;
}
