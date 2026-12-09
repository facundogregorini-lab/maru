import { ODDS_MODEL, validConfig, type EligibilityLevel, type OddsConfig, type OutreachRole, type OutreachStage } from "./config";

/**
 * Probabilidad estimada de una primera entrevista. Cuenta determinística sobre odds, sin IA:
 *
 *   oddsBase   = p0 / (1 − p0)
 *   encaje     = 2 ^ ((encaje − referencia) / intervalo)
 *   cv         = CV a medida ? m_cv : 1
 *   contacto   = referido ? m_ref : v1: contacto confirmado ? m_out : 1
 *                                   v2: 1 + (m_max − 1) · alcance, alcance = 1 − ∏ (1 − rol · etapa)
 *                (el referido reemplaza al contacto, no se suma)
 *   odds       = oddsBase · encaje · cv · contacto · elegibilidad
 *   p          = odds / (1 + odds)
 *
 * Postularse es condición para que la estimación se cumpla, no un multiplicador: no aparece en la cuenta.
 */

export type OddsInput = {
  /** Encaje persona-aviso, 0-100. Nunca el puntaje de calidad del CV. null/undefined: no hay un encaje confiable. */
  fit: number | null | undefined;
  /** CV a medida generado por Maru para esta vacante. */
  cvOptimized: boolean;
  /** La persona confirmó que contactó a quien recluta o decide (lo que cuenta en la v1). */
  outreachDone: boolean;
  /** Responsables de la búsqueda con su etapa (v2). null: sin contactar. */
  contacts?: OutreachContact[];
  /** Marcó a mano «Responsables contactados» (v2: cuenta como un mensaje a quien decide). */
  outreachMarked?: boolean;
  /** La persona confirmó que alguien de la empresa la refirió. */
  referral: boolean;
  eligibility: EligibilityLevel;
};

export type OutreachContact = { role: OutreachRole; stage: OutreachStage | null };

export type OddsFactors = { baselineOdds: number; fit: number; cv: number; outreach: number; eligibility: number };

export type OddsResult =
  | { ok: true; probability: number; odds: number; factors: OddsFactors; version: string }
  | { ok: false; reason: "sin_encaje" | "encaje_invalido" | "no_elegible" | "config_invalida" };

const clamp01 = (n: number) => (n <= 0 ? 0 : n >= 1 ? 1 : n);

const STAGE_ORDER: (OutreachStage | null)[] = [null, "enviada", "mensaje", "respondio"];
const stageRank = (s: OutreachStage | null) => STAGE_ORDER.indexOf(s);

/** Alcance del contacto, 0 a 1. En la v1 es todo o nada. */
export function outreachReach(input: Pick<OddsInput, "outreachDone" | "contacts" | "outreachMarked">, config: OddsConfig = ODDS_MODEL): number {
  const g = config.outreach;
  if (!g) return input.outreachDone ? 1 : 0;
  let miss = 1;
  for (const c of input.contacts ?? []) if (c.stage) miss *= 1 - clamp01(g.roleWeights[c.role] * g.stageWeights[c.stage]);
  const reach = 1 - miss;
  return input.outreachMarked ? Math.max(reach, g.manualReach) : reach;
}

/** Un encaje usable: número finito entre 0 y 100. */
export function validFit(fit: unknown): fit is number {
  return typeof fit === "number" && Number.isFinite(fit) && fit >= 0 && fit <= 100;
}

export function estimate(input: OddsInput, config: OddsConfig = ODDS_MODEL): OddsResult {
  if (!validConfig(config)) return { ok: false, reason: "config_invalida" };
  if (input.fit === null || input.fit === undefined) return { ok: false, reason: "sin_encaje" };
  if (!validFit(input.fit)) return { ok: false, reason: "encaje_invalido" };
  if (input.eligibility === "no_elegible") return { ok: false, reason: "no_elegible" };
  const elig = config.eligibilityFactors[input.eligibility];
  if (!(typeof elig === "number" && Number.isFinite(elig) && elig > 0)) return { ok: false, reason: "config_invalida" };

  const p0 = config.baselineProbability;
  const factors: OddsFactors = {
    baselineOdds: p0 / (1 - p0),
    fit: Math.pow(2, (input.fit - config.referenceFit) / config.fitDoublingInterval),
    cv: input.cvOptimized ? config.cvOddsMultiplier : 1,
    outreach: input.referral
      ? config.referralOddsMultiplier
      : config.outreach
        ? 1 + (config.outreach.maxOddsMultiplier - 1) * outreachReach(input, config)
        : input.outreachDone
          ? config.outreachOddsMultiplier
          : 1,
    eligibility: elig,
  };
  const odds = factors.baselineOdds * factors.fit * factors.cv * factors.outreach * factors.eligibility;
  if (!Number.isFinite(odds) || odds < 0) return { ok: false, reason: "config_invalida" };
  return { ok: true, probability: clamp01(odds / (1 + odds)), odds, factors, version: config.version };
}

/** Acciones recomendadas. «postular» es condición, no suma puntos: se ordena primero cuando corresponde. */
export type OddsAction = "cv" | "postular" | "contacto";

/** En qué punto está la postulación, para saber qué acciones quedan. */
export type OddsStage = "antes_de_postular" | "postulada";

export type ActionGain = {
  action: OddsAction;
  /** Puntos porcentuales que suma, sola. null: no suma (es condición). */
  gainPp: number | null;
  /** v2, en `next`: el paso con un responsable que más suma (índice en `contacts`) y a qué etapa lo lleva. */
  contact?: { index: number; stage: "enviada" | "mensaje" };
};

export type OddsPlan = {
  current: number;
  /** Si se completan las acciones recomendadas que quedan (nunca supone un referido). */
  achievable: number;
  /** Cada acción pendiente con lo que suma sola, en puntos porcentuales. */
  remaining: ActionGain[];
  /** La que toca ahora, respetando el orden lógico (CV antes de enviar, enviar antes de contactar). */
  next: ActionGain | null;
  version: string;
};

/**
 * Estimación actual, la alcanzable y la próxima acción. Después de postular, el CV ya no se puede cambiar para esta
 * vacante: deja de contar como acción pendiente. El referido nunca se da por hecho.
 * `cvSkipped`: la persona usó su propio CV (lo marcó a mano); no se le vuelve a proponer.
 */
export function plan(input: OddsInput, stage: OddsStage, config: OddsConfig = ODDS_MODEL, opts: { cvSkipped?: boolean } = {}): OddsPlan | null {
  const now = estimate(input, config);
  if (!now.ok) return null;
  const prob = (i: OddsInput) => {
    const r = estimate(i, config);
    return r.ok ? r.probability : now.probability;
  };
  const contacts = input.contacts ?? [];
  const graded = !!config.outreach && !input.referral;
  // v2: lo que depende de la persona es escribirle a cada responsable (llegar a «mensaje»); que respondan, no.
  const pendingContacts = graded ? contacts.some((c) => stageRank(c.stage) < stageRank("mensaje")) || (contacts.length === 0 && !input.outreachMarked) : false;

  const pending: Exclude<OddsAction, "postular">[] = [];
  if (stage === "antes_de_postular" && !input.cvOptimized && !opts.cvSkipped) pending.push("cv");
  if (graded ? pendingContacts : !input.outreachDone && !input.referral) pending.push("contacto");

  const contacted = (i: OddsInput): OddsInput =>
    !graded
      ? { ...i, outreachDone: true }
      : contacts.length
        ? { ...i, contacts: contacts.map((c) => (stageRank(c.stage) < stageRank("mensaje") ? { ...c, stage: "mensaje" as const } : c)) }
        : { ...i, outreachMarked: true };
  const withActions = (acts: Exclude<OddsAction, "postular">[]): number => {
    let i: OddsInput = { ...input, cvOptimized: input.cvOptimized || acts.includes("cv") };
    if (acts.includes("contacto")) i = contacted(i);
    return prob(i);
  };
  const remaining: ActionGain[] = pending.map((a) => ({ action: a, gainPp: 100 * (withActions([a]) - now.probability) }));
  const achievable = withActions(pending);

  let next: ActionGain | null = null;
  if (stage === "antes_de_postular") {
    next = remaining.find((r) => r.action === "cv") ?? { action: "postular", gainPp: null };
  } else {
    next = remaining.find((r) => r.action === "contacto") ?? null;
    // v2: el próximo paso es uno concreto, con el responsable que más suma.
    if (next && graded && contacts.length) {
      let best: ActionGain | null = null;
      contacts.forEach((c, index) => {
        const r = stageRank(c.stage);
        if (r >= stageRank("mensaje")) return;
        const to = r === 0 ? ("enviada" as const) : ("mensaje" as const);
        const gainPp = 100 * (prob({ ...input, contacts: contacts.map((x, j) => (j === index ? { ...x, stage: to } : x)) }) - now.probability);
        if (!best || gainPp > (best.gainPp ?? 0)) best = { action: "contacto", gainPp, contact: { index, stage: to } };
      });
      if (best) next = best;
    }
  }
  return { current: now.probability, achievable, remaining, next, version: now.version };
}
