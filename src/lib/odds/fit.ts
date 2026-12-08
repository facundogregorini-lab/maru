import type { TrackEligibility, TrackInput } from "../tracker";

/**
 * Encaje persona-aviso para la estimación de entrevista. Sale del desglose de Match sin la parte de preferencias
 * (modalidad, salario, contrato: lo que la persona quiere, no lo que sabe hacer) y sin nada de la calidad del CV:
 * adaptar el CV no cambia las calificaciones reales de la persona. Sin rol medido no hay encaje confiable.
 */

type Part = { puntos: number; max: number; conocido?: boolean };
export type FitParts = { rol: Part; seniority: Part; requisitos: Part };

const usable = (p: Part | undefined): p is Part =>
  !!p && p.conocido !== false && Number.isFinite(p.puntos) && Number.isFinite(p.max) && p.max > 0;

/** 0-100, o null si no se puede medir. */
export function candidateFit(parts: Partial<FitParts> | null | undefined): number | null {
  if (!parts || !usable(parts.rol)) return null;
  const known = [parts.rol, parts.seniority, parts.requisitos].filter(usable);
  const max = known.reduce((a, p) => a + p.max, 0);
  const pts = known.reduce((a, p) => a + Math.max(0, Math.min(p.max, p.puntos)), 0);
  return max > 0 ? Math.round((100 * pts) / max) : null;
}

type MatchLike = {
  breakdown?: FitParts;
  eligibility?: { status: "elegible" | "por_confirmar" | "no_elegible"; evidence: string[] };
  pending?: string[];
  unmet?: string[];
  eligibilityDeclared?: boolean;
};

/**
 * Elegibilidad de una búsqueda de Match. Una «no elegible» en la que la persona declaró poder trabajar ahí (permiso o
 * mudanza) queda por confirmar, no confirmada; sin esa declaración (por ejemplo, una guardada) sigue no elegible.
 * Un requisito excluyente claramente incumplido se avisa.
 */
export function eligibilityFromMatch(item: MatchLike): TrackEligibility {
  const st = item.eligibility?.status;
  if (!st) return { status: "desconocida" };
  if (st === "elegible" && item.unmet?.length) return { status: "requisito_incumplido", note: item.unmet[0] };
  if (st === "elegible") return { status: "elegible" };
  if (st === "no_elegible" && !item.eligibilityDeclared) {
    const ev = item.eligibility?.evidence[0];
    return { status: "no_elegible", ...(ev ? { note: ev.slice(0, 200) } : {}) };
  }
  const note = st === "no_elegible" ? item.pending?.[0] : item.eligibility?.evidence[0];
  return { status: "por_confirmar", ...(note ? { note: note.slice(0, 200) } : {}) };
}

/** Lo que se suma a la tarjeta al guardar o preparar una búsqueda de Match. */
export function trackFitFromMatch(item: MatchLike): Pick<TrackInput, "fit" | "eligibility"> {
  const score = candidateFit(item.breakdown);
  return { ...(score !== null ? { fit: { score, source: "match" as const } } : {}), eligibility: eligibilityFromMatch(item) };
}

type RadarLike = {
  score: number | null;
  eligibility: "eligible" | "needs_verification" | "blocked";
  eligibilityEvidence: string[];
  breakdown: { id: string; known: boolean; score: number | null; weight: number }[];
};

/**
 * Vacante del Radar: el encaje es experiencia y seniority (sin ubicación, compensación ni interés por la empresa).
 * «Bloqueada» es un requisito excluyente incumplido: la estimación se suprime.
 */
export function trackFitFromRadar(m: RadarLike | null | undefined): Pick<TrackInput, "fit" | "eligibility"> {
  if (!m) return {};
  const known = m.breakdown.filter((c) => (c.id === "experiencia" || c.id === "seniority") && c.known && c.score !== null && c.weight > 0);
  const w = known.reduce((a, c) => a + c.weight, 0);
  const score = m.score !== null && known.some((c) => c.id === "experiencia") && w > 0 ? Math.round(known.reduce((a, c) => a + c.weight * (c.score as number), 0) / w) : null;
  const note = m.eligibilityEvidence[0]?.slice(0, 200);
  const eligibility: TrackEligibility =
    m.eligibility === "blocked"
      ? { status: "no_elegible", ...(note ? { note } : {}) }
      : m.eligibility === "needs_verification"
        ? { status: "por_confirmar", ...(note ? { note } : {}) }
        : { status: "elegible" };
  return { ...(score !== null && score >= 0 && score <= 100 ? { fit: { score, source: "radar" as const } } : {}), eligibility };
}

/** Match que llegó a la postulación (handoff): mismo encaje, sin preferencias. */
export function trackFitFromHandoff(m: { parts: FitParts; elig?: TrackEligibility } | null | undefined): Pick<TrackInput, "fit" | "eligibility"> {
  if (!m) return {};
  const score = candidateFit(m.parts);
  return { ...(score !== null ? { fit: { score, source: "postulacion" as const } } : {}), ...(m.elig ? { eligibility: m.elig } : {}) };
}
