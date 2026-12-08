import type { TrackItem } from "../tracker";
import { ODDS_MODEL, type OddsConfig } from "./config";
import type { OddsSnapshot } from "./card";

/**
 * Calibración futura: comparar lo que se predijo con lo que pasó. Puro, para correr sobre tarjetas sincronizadas
 * o sobre eventos exportados de PostHog.
 *
 * Resultado que se predice: una invitación a primera entrevista dentro de `outcomeWindowDays` (60) desde el envío.
 * - «entrevista»: llegó a Entrevista u Oferta dentro de la ventana.
 * - «sin_entrevista»: rechazada o cerrada sin entrevista, o pasaron los 60 días sin entrevista.
 * - «pendiente»: postulada hace menos de 60 días y sin resultado. No es un fracaso: queda afuera.
 * - «excluida»: nunca se envió, la persona la retiró, o no hay predicción previa al resultado.
 *
 * Contra la fuga de información se usa la predicción guardada al enviar (o la última antes del resultado, que se
 * congela al pasar a Entrevista, Oferta o Descartada). Nunca se recalcula con datos de después.
 */

export type OutcomeLabel = "entrevista" | "sin_entrevista" | "pendiente" | "excluida";

export type Outcome = { label: OutcomeLabel; /** Predicción usada (si hay). */ prediction?: OddsSnapshot };

const DAY = 86_400_000;

export function outcomeOf(it: TrackItem, now: number, opts: { use?: "envio" | "ultima"; config?: OddsConfig } = {}): Outcome {
  const config = opts.config ?? ODDS_MODEL;
  const window = config.outcomeWindowDays * DAY;
  const prediction = opts.use === "ultima" ? (it.prediction?.latest ?? it.prediction?.atSubmission) : it.prediction?.atSubmission;
  const sent = it.appliedAt;
  if (typeof sent !== "number" || !prediction) return { label: "excluida" };
  if (it.status === "descartada" && it.closedReason === "retirada") return { label: "excluida", prediction };
  const interviewAt = it.statusAt?.entrevista ?? it.statusAt?.oferta;
  if (interviewAt !== undefined || it.status === "entrevista" || it.status === "oferta") {
    // Sin fecha registrada (tarjetas anteriores al registro de fechas) no se puede saber si fue dentro de la ventana.
    if (interviewAt === undefined) return { label: "excluida", prediction };
    return { label: interviewAt - sent <= window ? "entrevista" : "sin_entrevista", prediction };
  }
  if (it.status === "descartada") return { label: "sin_entrevista", prediction };
  return { label: now - sent > window ? "sin_entrevista" : "pendiente", prediction };
}

export type CalibrationRecord = {
  p: number;
  y: 0 | 1;
  /** Para cortar por segmento (encaje, estrategia; seniority o lugar si se suman). */
  segments?: Record<string, string>;
};

/** Registros con resultado conocido. Las pendientes y excluidas no entran. */
export function recordsFrom(items: TrackItem[], now: number, opts: { use?: "envio" | "ultima"; config?: OddsConfig } = {}): CalibrationRecord[] {
  const out: CalibrationRecord[] = [];
  for (const it of items) {
    const o = outcomeOf(it, now, opts);
    if (!o.prediction || (o.label !== "entrevista" && o.label !== "sin_entrevista")) continue;
    if (opts.config && o.prediction.v !== opts.config.version) continue;
    out.push({ p: o.prediction.p, y: o.label === "entrevista" ? 1 : 0, segments: { encaje: fitBand(o.prediction.fit), estrategia: strategyOf(o.prediction) } });
  }
  return out;
}

export const fitBand = (fit: number) => (fit >= 85 ? "85_100" : fit >= 70 ? "70_84" : fit >= 55 ? "55_69" : "0_54");

export const strategyOf = (s: Pick<OddsSnapshot, "cv" | "contacto" | "referido">) =>
  s.referido ? "referido" : s.cv && s.contacto ? "cv_y_contacto" : s.cv ? "cv" : s.contacto ? "contacto" : "sin_acciones";

/** Brier: promedio de (p − y)². 0 es perfecto; null sin datos. */
export function brierScore(records: CalibrationRecord[]): number | null {
  if (!records.length) return null;
  return records.reduce((a, r) => a + (r.p - r.y) ** 2, 0) / records.length;
}

export type CalibrationBin = { from: number; to: number; n: number; meanPredicted: number; observedRate: number };

/** Curva de calibración: agrupa por probabilidad predicha y compara el promedio predicho con la tasa observada. */
export function calibrationCurve(records: CalibrationRecord[], edges: number[] = [0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 1]): CalibrationBin[] {
  const bins: CalibrationBin[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const from = edges[i];
    const to = edges[i + 1];
    const inBin = records.filter((r) => r.p >= from && (i === edges.length - 2 ? r.p <= to : r.p < to));
    if (!inBin.length) continue;
    bins.push({
      from,
      to,
      n: inBin.length,
      meanPredicted: inBin.reduce((a, r) => a + r.p, 0) / inBin.length,
      observedRate: inBin.reduce((a, r) => a + r.y, 0) / inBin.length,
    });
  }
  return bins;
}

export type SegmentReport = { segment: string; n: number; positives: number; brier: number | null; meanPredicted: number; observedRate: number; enough: boolean };

/** Desempeño por segmento. `enough` marca si hay datos para sacar conclusiones (asociaciones, no efectos causales). */
export function bySegment(records: CalibrationRecord[], key: string, minN = 50): SegmentReport[] {
  const groups = new Map<string, CalibrationRecord[]>();
  for (const r of records) {
    const k = r.segments?.[key] ?? "sin_dato";
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  return [...groups.entries()]
    .map(([segment, rs]) => ({
      segment,
      n: rs.length,
      positives: rs.reduce((a, r) => a + r.y, 0),
      brier: brierScore(rs),
      meanPredicted: rs.reduce((a, r) => a + r.p, 0) / rs.length,
      observedRate: rs.reduce((a, r) => a + r.y, 0) / rs.length,
      enough: rs.length >= minN,
    }))
    .sort((a, b) => b.n - a.n);
}

/**
 * Cuándo vale la pena recalibrar: mínimo de resultados y de entrevistas observadas. Hasta entonces se mantiene el
 * modelo heurístico. Los umbrales son conservadores porque la tasa base es baja (~3 %).
 */
export function readyToRecalibrate(records: CalibrationRecord[], minOutcomes = 400, minPositives = 30): boolean {
  return records.length >= minOutcomes && records.reduce((a, r) => a + r.y, 0) >= minPositives;
}
