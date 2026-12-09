/**
 * Probabilidad estimada de una primera entrevista: configuración versionada del modelo.
 *
 * Vive aparte de los datos de cada postulación: la tarjeta guarda sólo el encaje, lo hecho y, en cada predicción, la
 * versión con la que se calculó. Los coeficientes son hipótesis iniciales de producto, no efectos causales medidos.
 * Se cambian creando una versión nueva (no editando la vigente), así las predicciones viejas siguen siendo comparables.
 */

/** Cómo está la elegibilidad de la persona para el aviso. «desconocida» nunca cuenta como confirmada. */
export type EligibilityLevel = "elegible" | "por_confirmar" | "desconocida" | "requisito_incumplido" | "no_elegible";

/** Rol de un responsable para el contacto graduado (v2): quien decide, quien recluta o quien puede referirte. */
export type OutreachRole = "decide" | "recluta" | "refiere";
/** Hasta dónde llegó la persona con un responsable. Sin contactar no aparece: no suma. */
export type OutreachStage = "enviada" | "mensaje" | "respondio";

/**
 * Contacto graduado (desde la v2): cada responsable aporta según su rol y su etapa.
 *   alcance  = 1 − ∏ (1 − rol · etapa)        (rendimientos decrecientes)
 *   contacto = 1 + (máximo − 1) · alcance
 */
export type GradedOutreach = {
  /** Multiplicador de odds con alcance 1. */
  maxOddsMultiplier: number;
  roleWeights: Record<OutreachRole, number>;
  stageWeights: Record<OutreachStage, number>;
  /** Alcance cuando la persona marcó el paso a mano, sin responsables cargados (como un mensaje a quien decide). */
  manualReach: number;
};

export type OddsConfig = {
  /** Identificador estable (sólo minúsculas, números y guiones bajos: viaja en los eventos). */
  version: string;
  /** Probabilidad base de pasar a una primera entrevista postulando sin referencia ni contacto, con encaje de referencia. */
  baselineProbability: number;
  /** Encaje (0-100) en el que el factor de encaje vale 1. */
  referenceFit: number;
  /** Cada cuántos puntos de encaje se duplican las odds. */
  fitDoublingInterval: number;
  /** CV a medida generado por Maru para esta vacante (multiplica las odds). */
  cvOddsMultiplier: number;
  /** Contacto confirmado con quien recluta o decide (v1: sí o no). Desde la v2 lo reemplaza `outreach`. */
  outreachOddsMultiplier: number;
  /** Contacto graduado por responsable (v2). Sin esto, el contacto es sí o no. */
  outreach?: GradedOutreach;
  /** Referido confirmado: reemplaza al contacto, no se suma. */
  referralOddsMultiplier: number;
  /** Ajuste por elegibilidad. «no_elegible» no tiene factor: la estimación se suprime. */
  eligibilityFactors: Record<Exclude<EligibilityLevel, "no_elegible">, number>;
  /** Resultado que se predice: invitación a una primera entrevista dentro de estos días desde el envío. */
  outcomeWindowDays: number;
  /** Fuentes que se usaron como contexto (ver BENCHMARK_SOURCES). */
  sources: readonly string[];
};

export type BenchmarkSource = {
  id: string;
  title: string;
  url: string;
  /** Qué resultado mide la fuente: no siempre es una entrevista. */
  outcome: "contratacion" | "entrevista_o_respuesta" | "embudo";
  /** Qué tipo de evidencia es. */
  evidence: "observacional" | "experimental" | "descriptiva";
  /** Para qué se usó en el modelo, en una línea. */
  use: string;
};

/**
 * Contexto de investigación de la versión 1. Ninguna fuente mide «probabilidad de entrevista para esta persona en
 * esta empresa»: miden contrataciones, respuestas o conversiones agregadas, en otros mercados.
 */
export const BENCHMARK_SOURCES: readonly BenchmarkSource[] = [
  {
    id: "ashby_referidos",
    title: "Ashby · Are Referred Candidates More Likely to Get Hired",
    url: "https://www.ashbyhq.com/talent-trends-report/reports/referrals",
    outcome: "contratacion",
    evidence: "observacional",
    use: "Orden de magnitud de la ventaja de un referido frente a una postulación sin contacto.",
  },
  {
    id: "ashby_benchmarks_2026",
    title: "Ashby · 2026 Recruiting Operations Benchmarks",
    url: "https://www.ashbyhq.com/talent-trends-report/reports/recruiting-operations-benchmarks-talent-trends",
    outcome: "embudo",
    evidence: "descriptiva",
    use: "Base de conversión de postulaciones entrantes a primera entrevista.",
  },
  {
    id: "ashby_productividad",
    title: "Ashby · Recruiter Productivity",
    url: "https://www.ashbyhq.com/talent-trends-report/reports/2023-recruiter-productivity-trends-report",
    outcome: "embudo",
    evidence: "descriptiva",
    use: "Volumen de postulaciones por búsqueda: contexto para una base baja.",
  },
  {
    id: "nber_w30886",
    title: "Algorithmic Writing Assistance on Jobseekers' Resumes Increases Hires (NBER w30886)",
    url: "https://www.nber.org/papers/w30886",
    outcome: "contratacion",
    evidence: "experimental",
    use: "Efecto de mejorar la redacción del CV, medido en contrataciones de un mercado laboral online.",
  },
  {
    id: "ijsa_senales",
    title: "The Signals That Matter: Resumes, Cover Letters, and Success on the Job Search (IJSA)",
    url: "https://doi.org/10.1111/ijsa.70022",
    outcome: "entrevista_o_respuesta",
    evidence: "observacional",
    use: "Qué señales del CV y la carta se asocian con avanzar en la búsqueda.",
  },
  {
    id: "isr_dm",
    title: "Just DM Me (Politely): Direct Messaging, Politeness, and Hiring Outcomes in Online Labor Markets (ISR)",
    url: "https://doi.org/10.1287/isre.2021.1003",
    outcome: "contratacion",
    evidence: "observacional",
    use: "Relación entre escribirle directo a quien contrata y el resultado.",
  },
];

/** Versión 1 (08/12/2026): hipótesis iniciales pedidas por el dueño. */
export const ODDS_MODEL_V1: OddsConfig = {
  version: "entrevista_v1",
  baselineProbability: 0.03,
  referenceFit: 70,
  fitDoublingInterval: 20,
  cvOddsMultiplier: 1.3,
  outreachOddsMultiplier: 1.6,
  referralOddsMultiplier: 3,
  eligibilityFactors: {
    elegible: 1,
    // Sin confirmar no es lo mismo que confirmada: baja la estimación y se avisa.
    por_confirmar: 0.7,
    desconocida: 0.85,
    requisito_incumplido: 0.5,
  },
  outcomeWindowDays: 60,
  sources: BENCHMARK_SOURCES.map((s) => s.id),
};

/**
 * Versión 2 (09/12/2026, pedido del dueño): el contacto deja de ser sí o no. Cada responsable suma según su rol y
 * hasta dónde llegó (invitación, mensaje, respuesta). Pesos calibrados para que 6 invitaciones den lo mismo que el
 * ×1,6 de la v1; con un mensaje a cada uno llega cerca de ×2,7. El referido sigue reemplazando al contacto.
 */
export const ODDS_MODEL_V2: OddsConfig = {
  ...ODDS_MODEL_V1,
  version: "entrevista_v2",
  outreach: {
    maxOddsMultiplier: 3,
    roleWeights: { decide: 1, recluta: 0.8, refiere: 0.5 },
    stageWeights: { enviada: 0.1, mensaje: 0.35, respondio: 0.8 },
    manualReach: 0.35,
  },
};

/** La versión que usa hoy el producto. */
export const ODDS_MODEL = ODDS_MODEL_V2;

const positive = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0;
const weight = (n: unknown) => positive(n) && (n as number) <= 1;

function validOutreach(o: GradedOutreach | undefined): boolean {
  if (!o) return true;
  return (
    positive(o.maxOddsMultiplier) &&
    o.maxOddsMultiplier >= 1 &&
    Object.values(o.roleWeights).every(weight) &&
    Object.values(o.stageWeights).every(weight) &&
    weight(o.manualReach)
  );
}

/** Una configuración usable: probabilidad base entre 0 y 1, intervalos y multiplicadores positivos y finitos. */
export function validConfig(c: OddsConfig): boolean {
  return (
    /^[a-z0-9_]{1,40}$/.test(c.version) &&
    positive(c.baselineProbability) &&
    c.baselineProbability < 1 &&
    typeof c.referenceFit === "number" &&
    Number.isFinite(c.referenceFit) &&
    positive(c.fitDoublingInterval) &&
    positive(c.cvOddsMultiplier) &&
    positive(c.outreachOddsMultiplier) &&
    positive(c.referralOddsMultiplier) &&
    Object.values(c.eligibilityFactors).every(positive) &&
    validOutreach(c.outreach) &&
    positive(c.outcomeWindowDays)
  );
}
