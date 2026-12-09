import type { TrackItem } from "../tracker";
import { ODDS_MODEL, type OddsConfig } from "./config";
import { cvOptimized, outreachDone, reachOf } from "./card";

/**
 * Eventos versionados para calibrar la estimación más adelante. Salen de comparar la tarjeta antes y después de un
 * cambio (así ninguna herramienta tiene que acordarse de mandarlos). Sólo valores cerrados y números: nunca el
 * puesto, la empresa, el link, el CV, las notas ni los mensajes. La postulación se identifica con un id al azar
 * (`aid`) que no deriva de ningún dato.
 */

export type OddsEvent =
  | "prob_busqueda_guardada"
  | "prob_encaje_medido"
  | "prob_cv_completado"
  | "prob_postulacion_enviada"
  | "prob_contacto_confirmado"
  | "prob_referido_confirmado"
  | "prob_estimacion_actualizada"
  | "prob_primera_entrevista"
  | "prob_postulacion_cerrada"
  | "prob_oferta";

export type OddsEventProps = Record<string, string | number | boolean>;

const SAFE = /^[a-z0-9_-]{1,40}$/i;

/** Lo que viaja en todos: versión, id al azar, estado y lo que se sabía en ese momento. */
function base(it: TrackItem, now: number, config: OddsConfig): OddsEventProps {
  const snap = it.prediction?.latest;
  const out: OddsEventProps = {
    modelo: config.version,
    app: it.aid ?? "sin_id",
    estado: it.status,
    cv: cvOptimized(it),
    contacto: outreachDone(it),
    referido: !!it.referral,
    ...(config.outreach ? { alcance: Math.round(reachOf(it, config) * 100) / 100 } : {}),
    elegibilidad: it.eligibility?.status ?? "desconocida",
    ts: now,
  };
  if (typeof it.fit?.score === "number") out.encaje = Math.round(it.fit.score);
  if (snap) {
    out.prob = snap.p;
    out.prob_modelo = snap.v;
  }
  if (it.appliedAt) out.dias_desde_envio = Math.max(0, Math.floor((now - it.appliedAt) / 86_400_000));
  return out;
}

export function sanitize(props: OddsEventProps): OddsEventProps {
  const out: OddsEventProps = {};
  for (const [k, v] of Object.entries(props)) {
    if (!SAFE.test(k)) continue;
    if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) out[k] = v;
    else if (typeof v === "string" && SAFE.test(v)) out[k] = v;
  }
  return out;
}

/** Los eventos que corresponden a pasar de `prev` a `next` (prev null: tarjeta nueva). */
export function oddsEventsFor(prev: TrackItem | null, next: TrackItem, now = Date.now(), config: OddsConfig = ODDS_MODEL): { event: OddsEvent; props: OddsEventProps }[] {
  const out: { event: OddsEvent; props: OddsEventProps }[] = [];
  const props = base(next, now, config);
  const push = (event: OddsEvent, extra: OddsEventProps = {}) => out.push({ event, props: sanitize({ ...props, ...extra }) });

  if (!prev) push("prob_busqueda_guardada", { fuente: next.fit?.source ?? "sin_encaje" });
  if (next.fit && (prev?.fit?.score !== next.fit.score || prev?.fit?.source !== next.fit.source)) push("prob_encaje_medido", { fuente: next.fit.source });
  if (cvOptimized(next) && !(prev && cvOptimized(prev))) push("prob_cv_completado");
  if (next.status === "postulada" && prev?.status !== "postulada" && (!prev || prev.status === "guardada")) push("prob_postulacion_enviada");
  if (outreachDone(next) && !(prev && outreachDone(prev))) push("prob_contacto_confirmado");
  if (next.referral && !prev?.referral) push("prob_referido_confirmado");
  const a = prev?.prediction?.latest;
  const b = next.prediction?.latest;
  if (b && (!a || a.p !== b.p || a.v !== b.v)) push("prob_estimacion_actualizada", { prob_anterior: a?.p ?? -1 });
  // La primera vez que llega a Entrevista (volver a moverla no cuenta de nuevo).
  if (next.status === "entrevista" && prev?.status !== "entrevista" && !prev?.statusAt?.entrevista && !prev?.statusAt?.oferta) push("prob_primera_entrevista");
  if (next.status === "oferta" && prev?.status !== "oferta") push("prob_oferta");
  if (next.status === "descartada" && (prev?.status !== "descartada" || prev?.closedReason !== next.closedReason)) push("prob_postulacion_cerrada", { motivo: next.closedReason ?? "sin_motivo" });
  return out;
}
