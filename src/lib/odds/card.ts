import type { TrackItem } from "../tracker";
import { ODDS_MODEL, type EligibilityLevel, type OddsConfig } from "./config";
import { estimate, plan, type OddsInput, type OddsPlan } from "./model";

/**
 * De una tarjeta del seguimiento a la estimación: qué cuenta como hecho, qué se muestra según el estado y la foto
 * de cada predicción para calibrar después. Puro (sólo tipos de tracker.ts, sin localStorage).
 */

/** Quienes reclutan o deciden (como los clasifica la extensión). Pares y «puede referirte» no cuentan como contacto. */
export const OUTREACH_KINDS = new Set(["hiring_manager", "recruiter", "people", "lider_area", "jefe_directo", "recruiting", "recruiting_liderazgo"]);
/** Estados que la persona marcó después de escribirle. Encontrar el contacto o tener la invitación escrita no alcanza. */
const CONTACTED = new Set(["enviada", "mensaje", "respondio"]);

/** CV a medida para esta vacante: sólo el que Maru generó (queda como artefacto «cv»). Marcarlo a mano no cuenta. */
export const cvOptimized = (it: Pick<TrackItem, "artifacts">) => it.artifacts.some((a) => a.kind === "cv");

/** Contacto confirmado: le escribió a alguien que recluta o decide, o marcó a mano que lo hizo. */
export function outreachDone(it: Pick<TrackItem, "contacts" | "marked">): boolean {
  if (it.marked?.includes("responsables")) return true;
  return (it.contacts ?? []).some((c) => OUTREACH_KINDS.has(c.kind) && CONTACTED.has(c.status));
}

export function eligibilityOf(it: Pick<TrackItem, "eligibility">): EligibilityLevel {
  return it.eligibility?.status ?? "desconocida";
}

export function oddsInput(it: TrackItem): OddsInput {
  return {
    fit: it.fit?.score ?? null,
    cvOptimized: cvOptimized(it),
    outreachDone: outreachDone(it),
    referral: !!it.referral,
    eligibility: eligibilityOf(it),
  };
}

export type ClosedReason = "rechazada" | "retirada" | "cerrada";

export type OddsView =
  | {
      kind: "estimacion";
      plan: OddsPlan;
      /** Todavía no se postuló: la estimación supone que se postula. */
      conditional: boolean;
      fit: number;
      eligibility: EligibilityLevel;
      /** Por qué la elegibilidad no está confirmada (texto del aviso o de Match). */
      note?: string;
      /** Marcó el CV a mano: no suma, y se explica. */
      cvManual: boolean;
      referral: boolean;
    }
  | { kind: "sin_estimacion"; reason: "sin_encaje" | "encaje_invalido" | "config_invalida" }
  | { kind: "suprimida"; note?: string }
  | { kind: "entrevista" }
  | { kind: "oferta" }
  | { kind: "cerrada"; reason?: ClosedReason };

export function oddsView(it: TrackItem, config: OddsConfig = ODDS_MODEL): OddsView {
  if (it.status === "entrevista") return { kind: "entrevista" };
  if (it.status === "oferta") return { kind: "oferta" };
  if (it.status === "descartada") return { kind: "cerrada", reason: it.closedReason };
  const input = oddsInput(it);
  const r = estimate(input, config);
  if (!r.ok) return r.reason === "no_elegible" ? { kind: "suprimida", note: it.eligibility?.note } : { kind: "sin_estimacion", reason: r.reason };
  const cvManual = !input.cvOptimized && !!it.marked?.includes("cv");
  const p = plan(input, it.status === "guardada" ? "antes_de_postular" : "postulada", config, { cvSkipped: cvManual });
  if (!p) return { kind: "sin_estimacion", reason: "config_invalida" };
  return { kind: "estimacion", plan: p, conditional: it.status === "guardada", fit: input.fit as number, eligibility: input.eligibility, note: it.eligibility?.note, cvManual, referral: input.referral };
}

/** Foto de una predicción: sólo lo que se sabía en ese momento. Sin textos del aviso, del CV ni de los mensajes. */
export type OddsSnapshot = {
  v: string;
  at: number;
  p: number;
  fit: number;
  cv: boolean;
  contacto: boolean;
  referido: boolean;
  elig: EligibilityLevel;
  estado: "guardada" | "postulada";
};

export function snapshotFor(it: TrackItem, now: number, config: OddsConfig = ODDS_MODEL): OddsSnapshot | null {
  if (it.status !== "guardada" && it.status !== "postulada") return null;
  const input = oddsInput(it);
  const r = estimate(input, config);
  if (!r.ok) return null;
  return {
    v: r.version,
    at: now,
    p: Math.round(r.probability * 10_000) / 10_000,
    fit: Math.round(input.fit as number),
    cv: input.cvOptimized,
    contacto: input.outreachDone,
    referido: input.referral,
    elig: input.eligibility,
    estado: it.status,
  };
}

const sameSnapshot = (a: OddsSnapshot | undefined, b: OddsSnapshot) =>
  !!a && a.v === b.v && a.p === b.p && a.fit === b.fit && a.cv === b.cv && a.contacto === b.contacto && a.referido === b.referido && a.elig === b.elig && a.estado === b.estado;

/**
 * Actualiza la predicción guardada en la tarjeta. Sólo mientras no hay resultado (guardada o postulada): desde la
 * entrevista, la oferta o el cierre queda congelada, así lo que se haga después no se filtra en la calibración.
 * También guarda la predicción del momento del envío, la primera vez que la tarjeta está postulada.
 */
export function withPrediction(it: TrackItem, now: number, config: OddsConfig = ODDS_MODEL): TrackItem {
  const snap = snapshotFor(it, now, config);
  const prev = it.prediction;
  if (!snap) {
    // Sin estimación posible (sin encaje, no elegible) mientras no hay resultado: la última foto deja de valer.
    if ((it.status === "guardada" || it.status === "postulada") && prev?.latest) {
      const { latest: _drop, ...rest } = prev;
      void _drop;
      return { ...it, prediction: rest };
    }
    return it;
  }
  const latest = sameSnapshot(prev?.latest, snap) ? prev!.latest! : snap;
  const atSubmission = prev?.atSubmission ?? (it.status === "postulada" ? latest : undefined);
  if (latest === prev?.latest && atSubmission === prev?.atSubmission) return it;
  return { ...it, prediction: { ...(atSubmission ? { atSubmission } : {}), latest } };
}
