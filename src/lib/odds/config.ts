/**
 * Probabilidad estimada de una primera entrevista: configuración versionada del modelo.
 *
 * Vive aparte de los datos de cada postulación: la tarjeta guarda sólo el encaje, lo hecho y, en cada predicción, la
 * versión con la que se calculó. Los coeficientes son hipótesis iniciales de producto, no efectos causales medidos.
 * Se cambian creando una versión nueva (no editando la vigente), así las predicciones viejas siguen siendo comparables.
 */

/** Cómo está la elegibilidad de la persona para el aviso. «desconocida» nunca cuenta como confirmada. */
export type EligibilityLevel = "elegible" | "por_confirmar" | "desconocida" | "requisito_incumplido" | "no_elegible";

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
  /** Contacto confirmado con quien recluta o decide. */
  outreachOddsMultiplier: number;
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

/** La versión que usa hoy el producto. */
export const ODDS_MODEL = ODDS_MODEL_V1;

const positive = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0;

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
    positive(c.outcomeWindowDays)
  );
}
