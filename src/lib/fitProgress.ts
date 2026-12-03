import type { HandoffMatch } from "./match/clientStore";

/** Parte del match que una respuesta puede mostrar mejor. Rol y nivel dependen de la trayectoria y no se tocan. */
export type FitPart = "requisitos" | "preferencias";

/** Lo que el análisis de la postulación dice de cada pregunta (las sesiones viejas no lo traen). */
export type FitQuestion = { id: string; brechas?: number[]; parte?: FitPart; opciones_que_no_suman?: string[] };

export type QuestionFit = { estado: "pendiente" | "suma" | "declarada"; parte: FitPart; puntos: number };
export type GapFit = { estado: "pendiente" | "cubierta" | "declarada" | "sin_pregunta"; pregunta: number | null; preguntaId: string | null };

export type FitProgress = {
  preguntas: Record<string, QuestionFit>;
  brechas: GapFit[];
  /** Sólo con match de la búsqueda. */
  match: null | { inicial: number; actual: number; posible: number; suma: Record<FitPart, number> };
};

const MAX_SCORE = 99;

const answerOf = (answers: Record<string, string>, id: string) => (answers[id] ?? "").trim();

/**
 * Estima cuánto sube el match con las respuestas. Es una cuenta del código, no de la IA:
 * lo que le falta a requisitos y preferencias se achica según la parte de las brechas que las preguntas
 * cubren (si cubren 3 de 6, como mucho se recupera la mitad), y se reparte entre las preguntas de esa parte.
 * Una respuesta que dice que no se cumple (por ejemplo «Necesito sponsor») se declara pero no suma.
 */
export function fitProgress(match: HandoffMatch | null | undefined, brechas: string[], preguntas: FitQuestion[], answers: Record<string, string>): FitProgress {
  const valid = (q: FitQuestion) => (q.brechas ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < brechas.length);
  const estado = (q: FitQuestion): QuestionFit["estado"] => {
    const a = answerOf(answers, q.id);
    if (!a) return "pendiente";
    return (q.opciones_que_no_suman ?? []).some((o) => o.trim().toLowerCase() === a.toLowerCase()) ? "declarada" : "suma";
  };

  const covered = new Set(preguntas.flatMap(valid));
  const share = brechas.length ? covered.size / brechas.length : 0;
  const parte = (q: FitQuestion): FitPart => (q.parte === "preferencias" ? "preferencias" : "requisitos");

  const pointsFor: Record<string, number> = {};
  for (const p of ["requisitos", "preferencias"] as FitPart[]) {
    const qs = preguntas.filter((q) => parte(q) === p && valid(q).length > 0);
    const part = match?.parts[p];
    const pool = part && qs.length ? Math.round(Math.max(0, part.max - part.puntos) * share) : 0;
    qs.forEach((q, i) => {
      pointsFor[q.id] = Math.floor(pool / qs.length) + (i < pool % qs.length ? 1 : 0);
    });
  }

  const out: Record<string, QuestionFit> = {};
  for (const q of preguntas) out[q.id] = { estado: estado(q), parte: parte(q), puntos: pointsFor[q.id] ?? 0 };

  const gaps: GapFit[] = brechas.map((_, i) => {
    const idx = preguntas.findIndex((q) => valid(q).includes(i));
    if (idx < 0) return { estado: "sin_pregunta", pregunta: null, preguntaId: null };
    const linked = preguntas.filter((q) => valid(q).includes(i)).map((q) => out[q.id].estado);
    const e = linked.includes("suma") ? "cubierta" : linked.includes("declarada") ? "declarada" : "pendiente";
    return { estado: e, pregunta: idx + 1, preguntaId: preguntas[idx].id };
  });

  let fit: FitProgress["match"] = null;
  if (match) {
    const suma: Record<FitPart, number> = { requisitos: 0, preferencias: 0 };
    let posible = 0;
    for (const q of preguntas) {
      const f = out[q.id];
      if (f.estado === "suma") suma[f.parte] += f.puntos;
      if (f.estado !== "declarada") posible += f.puntos;
    }
    fit = {
      inicial: match.score,
      actual: Math.min(MAX_SCORE, match.score + suma.requisitos + suma.preferencias),
      posible: Math.min(MAX_SCORE, match.score + posible),
      suma,
    };
  }
  return { preguntas: out, brechas: gaps, match: fit };
}

/** Con un encaje de rol menor a la mitad, el total no pasa de 40 (mismas reglas que el ranking). */
const ROLE_FLOOR = 0.5;
const ROLE_CAP_POINTS = 40;

/**
 * Match medido con las respuestas: rol y nivel quedan como en la búsqueda; requisitos y preferencias salen
 * de la re-evaluación, acotados a su máximo. La diferencia se suma al puntaje original (que puede no ser la suma exacta
 * de las partes, por ejemplo en el orden por reglas).
 */
export function measuredMatch(base: HandoffMatch, nuevo: { requisitos: number; preferencias: number }): HandoffMatch {
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(Number.isFinite(n) ? n : 0)));
  const req = clamp(nuevo.requisitos, base.parts.requisitos.max);
  const pref = clamp(nuevo.preferencias, base.parts.preferencias.max);
  let score = base.score + (req - base.parts.requisitos.puntos) + (pref - base.parts.preferencias.puntos);
  if (base.parts.rol.puntos < base.parts.rol.max * ROLE_FLOOR) score = Math.min(score, Math.max(base.score, ROLE_CAP_POINTS));
  return {
    score: Math.max(0, Math.min(MAX_SCORE, Math.round(score))),
    parts: { ...base.parts, requisitos: { ...base.parts.requisitos, puntos: req }, preferencias: { ...base.parts.preferencias, puntos: pref } },
  };
}
