import { eligibilityFromMatch } from "../odds/fit";
import { forgetProfile } from "../profileStore";
import type { TrackEligibility } from "../tracker";
import { POSTULACIONES_EVENT, POSTULACIONES_KEY } from "../postulaciones";
import { load, remove, save } from "../storage";
import type { ExternalJob } from "./api-schemas";
import type { ScoreBreakdown } from "./ranking";
import type { Interactions, MatchPrefs, MatchProfile } from "./types";

/**
 * Datos personales del match: viven en este navegador y, con sesión, se copian a la cuenta (src/lib/sync/client.ts).
 * El ranking los recibe para ordenar y no los guarda.
 */

const KEY = "maru:match:v1";
export const HANDOFF_KEY = "maru:handoff:postulacion";

export type MatchState = {
  profile: MatchProfile | null;
  prefs: MatchPrefs | null;
  interactions: Interactions;
  external: ExternalJob[];
  updatedAt: number;
};

export const EMPTY_STATE: MatchState = { profile: null, prefs: null, interactions: { saved: [], discarded: [] }, external: [], updatedAt: 0 };

export function loadMatch(): MatchState {
  const s = load<MatchState>(KEY);
  return s ? { ...EMPTY_STATE, ...s, interactions: { ...EMPTY_STATE.interactions, ...s.interactions } } : EMPTY_STATE;
}

export function saveMatch(s: MatchState): void {
  save(KEY, { ...s, updatedAt: Date.now() });
}

/** Lo último armado en cada herramienta y el seguimiento: también son datos de la persona. */
const TOOL_KEYS = ["maru:sesion:v2", "maru:cv:v1", "maru:carta:v1", "maru:entrevista:v1", "maru:video:v1", "maru:tracker:v1", POSTULACIONES_KEY];

/** Borra todo lo de Maru en este navegador: perfil, match, búsquedas propias, lo armado en cada herramienta y el seguimiento. */
export function forgetEverything(): void {
  remove(KEY);
  remove(HANDOFF_KEY);
  for (const k of TOOL_KEYS) remove(k);
  // La extensión también suelta las postulaciones que tenía copiadas de este navegador.
  try { window.dispatchEvent(new Event(POSTULACIONES_EVENT)); } catch { /* sin window */ }
  forgetProfile();
}

export type HandoffTarget = "postulacion" | "carta" | "entrevista" | "video";
/** Match que Maru calculó para la búsqueda: la postulación lo muestra como punto de partida. */
export type MatchPart = { puntos: number; max: number; conocido?: boolean };
export type HandoffMatch = {
  score: number;
  parts: { rol: MatchPart; seniority: MatchPart; requisitos: MatchPart; preferencias: MatchPart };
  /** Elegibilidad según Match, para la estimación de entrevista del Seguimiento. */
  elig?: TrackEligibility;
};
export type Handoff = { id?: string; jobUrl: string; jobText: string; title: string; company: string; at: number; to?: HandoffTarget; match?: HandoffMatch };

/** Arma el match para pasarlo a la postulación; sin desglose (búsquedas viejas o externas) no se pasa. */
export function matchForHandoff(item: { score: number; breakdown?: ScoreBreakdown } & Parameters<typeof eligibilityFromMatch>[0]): HandoffMatch | undefined {
  const b = item.breakdown;
  if (!b || !Number.isFinite(item.score)) return undefined;
  const part = (x: { puntos: number; max: number; conocido?: boolean }): MatchPart => ({
    puntos: Math.max(0, Math.min(x.max, Math.round(x.puntos))),
    max: x.max,
    ...(x.conocido === false ? { conocido: false } : {}),
  });
  return {
    score: Math.round(item.score),
    parts: { rol: part(b.rol), seniority: part(b.seniority), requisitos: part(b.requisitos), preferencias: part(b.preferencias) },
    elig: eligibilityFromMatch(item),
  };
}

/** Deja una búsqueda lista para otra herramienta (postulación, carta, entrevista o video). */
export function handoffJob(to: HandoffTarget, h: Omit<Handoff, "at" | "to">): void {
  save(HANDOFF_KEY, { ...h, to, at: Date.now() } satisfies Handoff);
}

/** "Preparar mi postulación": deja la búsqueda lista para el coach de postulación. */
export function handoffToPostulacion(h: Omit<Handoff, "at" | "to">): void {
  handoffJob("postulacion", h);
}

/** Mira, sin tomarla, la búsqueda que dejaron para esta herramienta. */
export function peekHandoff(to: HandoffTarget, maxAgeMs = 60 * 60_000): Handoff | null {
  const h = load<Handoff>(HANDOFF_KEY);
  return h && (h.to ?? "postulacion") === to && Date.now() - h.at < maxAgeMs ? h : null;
}

/** Toma la búsqueda que dejaron para esta herramienta (y sólo para esta). */
export function takeHandoff(to: HandoffTarget = "postulacion", maxAgeMs = 60 * 60_000): Handoff | null {
  const h = load<Handoff>(HANDOFF_KEY);
  if (!h || (h.to ?? "postulacion") !== to) return null;
  remove(HANDOFF_KEY);
  return Date.now() - h.at < maxAgeMs ? h : null;
}

/*
 * El afinado con IA vale 24 horas por perfil y preferencias (el servidor no vuelve a llamar a la IA en ese lapso).
 * El navegador recuerda cuándo terminó para pedir directo el orden afinado, sin mostrar antes el orden por reglas.
 */
const REFINED_KEY = "maru:match:afinado:v1";
const REFINED_TTL_MS = 24 * 60 * 60 * 1000;

export function searchHash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export function refinedRecently(hash: string): boolean {
  try {
    const raw = JSON.parse(localStorage.getItem(REFINED_KEY) || "null") as { hash?: string; at?: string } | null;
    return !!raw && raw.hash === hash && !!raw.at && Date.now() - Date.parse(raw.at) < REFINED_TTL_MS;
  } catch {
    return false;
  }
}

export function rememberRefined(hash: string, at: string) {
  try { localStorage.setItem(REFINED_KEY, JSON.stringify({ hash, at })); } catch { /* sin almacenamiento: se vuelve a pedir por reglas primero */ }
}
