import { PRIORITY_INTEREST } from "./radar/match/score";
import type { Priority, RadarMatch } from "./radar/types";

/**
 * Un solo puntaje para Match, Radar y Alertas (pedido del dueño, 03/12/2026): 70 % encaje con tu perfil + 30 % lo que
 * buscás. «Lo que buscás» es el promedio entre la prioridad de la empresa (P1 100 · P2 70 · P3 40; las empresas que
 * no seguís cuentan como P3) y tus preferencias (modalidad, lugar, contrato, salario). La elegibilidad no entra: es un
 * filtro, no un puntaje. Puro y sin red.
 */

export const FIT_SHARE = 0.7;

export type UnifiedScore = {
  score: number;
  /** Encaje con el perfil, 0-100. */
  fit: number;
  /** Lo que buscás, 0-100. */
  want: number;
  /** La prioridad con la que se calculó (P3 si no la sigue). */
  priority: Priority | null;
};

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

/** undefined: la persona no sigue la empresa → cuenta como P3. null: la sigue sin prioridad. */
export function wantScore(priority: Priority | null | undefined, prefs: number | null): { want: number; priority: Priority | null } {
  const p = priority === undefined ? "P3" : priority;
  const interest = PRIORITY_INTEREST[String(p)] ?? PRIORITY_INTEREST.null;
  return { want: clamp(prefs === null ? interest : (interest + prefs) / 2), priority: p };
}

export function unify(fit: number, priority: Priority | null | undefined, prefs: number | null): UnifiedScore {
  const w = wantScore(priority, prefs);
  const f = clamp(fit);
  return { score: clamp(FIT_SHARE * f + (1 - FIT_SHARE) * w.want), fit: f, want: w.want, priority: w.priority };
}

type MatchLike = { score: number; breakdown?: { preferencias: { puntos: number; max: number } } };

/** Búsqueda de Match: el encaje es el puntaje de Match; las preferencias, su parte de preferencias. */
export function fromMatch(item: MatchLike, priority: Priority | null | undefined): UnifiedScore {
  const pref = item.breakdown?.preferencias;
  return unify(item.score, priority, pref && pref.max > 0 ? (100 * pref.puntos) / pref.max : null);
}

/**
 * Vacante del Radar: el encaje sale de experiencia y seniority; las preferencias, de ubicación y compensación (cada
 * uno con su peso). El criterio «interés por la empresa» no se usa: la prioridad entra directo.
 */
export function fromRadar(m: Pick<RadarMatch, "score" | "breakdown">, priority: Priority | null | undefined): UnifiedScore | null {
  if (m.score === null) return null;
  const avg = (ids: string[]) => {
    const known = m.breakdown.filter((c) => ids.includes(c.id) && c.known && c.score !== null && c.weight > 0);
    const w = known.reduce((a, c) => a + c.weight, 0);
    return w ? known.reduce((a, c) => a + c.weight * c.score!, 0) / w : null;
  };
  return unify(avg(["experiencia", "seniority"]) ?? m.score, priority, avg(["ubicacion", "compensacion"]));
}
