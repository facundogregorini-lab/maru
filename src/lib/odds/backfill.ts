import type { RankedItem } from "../match/ranking";
import { normalizeUrl, type TrackInput, type TrackItem } from "../tracker";
import { trackFitFromMatch, trackFitFromRadar } from "./fit";

/**
 * Tarjetas guardadas antes de la estimación de entrevista: no tienen encaje. Se busca la misma búsqueda en Match
 * (ranking por reglas, sin IA) y en el Radar de la persona: por id del inventario, por link o por puesto y empresa.
 * Muchas tarjetas no tienen el id del inventario aunque vengan de Match (guardadas desde Oportunidades del Radar o
 * desde la extensión), así que el id no alcanza.
 */

/** Id del inventario de Match (el mismo criterio que usa el tablero para buscar el texto del aviso). */
export const isInventoryId = (id: string) => /^[a-f0-9]{6,40}$/.test(id);

/** Cómo está el encaje de una tarjeta que no lo tiene, para explicarlo en el módulo. */
export type FitHint = "midiendo" | "sin_perfil" | "no_esta";

// v2: desde que también se busca por link y por puesto + empresa, se reintenta lo que la v1 no encontró.
export const ATTEMPTS_KEY = "maru:tracker:encaje:v2";
/** Una búsqueda que no apareció se vuelve a probar a la semana (el inventario cambia). */
export const RETRY_MS = 7 * 24 * 60 * 60 * 1000;

export type Attempts = Record<string, { at: number; found: boolean }>;

/** Tarjetas sin encaje que vale la pena buscar ahora: activas y sin un intento reciente. */
export function pendingFit(items: TrackItem[], attempts: Attempts, now: number): TrackItem[] {
  return items.filter((it) => {
    if (it.fit) return false;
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

/** Vacante del Radar con su evaluación (lo que devuelve /api/radar/oportunidades). */
export type RadarJobLike = { url: string; title: string; companyName: string; match: Parameters<typeof trackFitFromRadar>[0] };

const nameKey = (title: string, company: string) => `${fold(title)}|${fold(company)}`;
const matchUrls = (m: RankedItem) => (m.sources ?? []).flatMap((s) => [s.applyUrl, s.url]).filter((u): u is string => !!u && !u.startsWith("maru:")).map(normalizeUrl);

/**
 * El encaje de una tarjeta, buscándola en orden: id del inventario, link (Match y Radar) y puesto + empresa
 * (Match y Radar). Sólo vale una vacante del Radar ya evaluada. null: no está en ningún lado.
 */
export function findFit(card: TrackItem, src: { saved: Map<string, RankedItem>; match: RankedItem[]; radar: RadarJobLike[] }): Pick<TrackInput, "fit" | "eligibility"> | null {
  const fromMatch = (m: RankedItem | undefined) => {
    if (!m) return null;
    const r = trackFitFromMatch(m);
    return r.fit ? r : null;
  };
  const fromRadar = (j: RadarJobLike | undefined) => {
    if (!j?.match) return null;
    const r = trackFitFromRadar(j.match);
    return r.fit ? r : null;
  };
  const byId = fromMatch(src.saved.get(card.id));
  if (byId) return byId;
  const url = normalizeUrl(card.jobUrl);
  if (url) {
    const m = fromMatch(src.match.find((x) => matchUrls(x).includes(url)));
    if (m) return m;
    const r = fromRadar(src.radar.find((j) => normalizeUrl(j.url) === url));
    if (r) return r;
  }
  if (!card.title || !card.company) return null;
  const key = nameKey(card.title, card.company);
  return fromMatch(src.match.find((x) => nameKey(x.title, x.company) === key)) ?? fromRadar(src.radar.find((j) => nameKey(j.title, j.companyName) === key));
}

/** El texto que explica por qué una tarjeta no tiene estimación. */
export function hintFor(it: TrackItem, state: { hasProfile: boolean; running: boolean; attempts: Attempts }): FitHint | undefined {
  if (it.fit) return undefined;
  if (state.running) return "midiendo";
  if (state.attempts[it.id]?.found === false) return state.hasProfile ? "no_esta" : "sin_perfil";
  return undefined;
}
