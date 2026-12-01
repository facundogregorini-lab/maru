import { extract, familyFromTitle } from "../../match/extract";
import { functionMismatch, levelScore, levelVerdict, postingLevel, targetRange } from "../../match/fit";
import { FAMILY_LABEL, SENIORITY_LABEL } from "../../match/labels";
import type { MatchPrefs, MatchProfile, RoleFamily } from "../../match/types";
import { fold } from "../identity";
import type { JobOpening, Priority, RadarSettings, VisaVerdict } from "../types";
import { COUNTRY_NAMES_ES, EU, REGION_COUNTRIES, placesIn, type Region } from "./eligibility";
import { VISA_LABEL, visaApplies } from "./visa";

/**
 * Primer corte de Oportunidades (sin red ni IA): de las miles de vacantes abiertas en las empresas que sigue la
 * persona, cuáles tienen sentido para ella. Filtros duros con su motivo (ubicación y modalidad, área, nivel,
 * avisos genéricos) y un puntaje de relevancia para ordenar; las mejores 20 por empresa quedan como «relevantes».
 * Nada se borra: lo descartado se puede ver y rescatar. El match completo (descripción + IA) corre sólo sobre
 * las relevantes.
 */

export type TriageTier = "relevante" | "otras" | "a_verificar" | "descartada";
/** «visa»: fuera de donde puede trabajar, pero aceptó visa tramitada por la empresa (lo decide la lectura del aviso). */
export type TriageCode = "ubicacion" | "remoto_otro_pais" | "area" | "nivel" | "generico" | "visa";
export type Triage = { tier: TriageTier; code: TriageCode | null; reason: string; relevance: number; /** Se parece a lo que busca (título o área): requisito para ser relevante. */ onTarget?: boolean };

export const RELEVANT_PER_COMPANY = 20;

/** Veredicto de la IA sobre el título (paso 2), por título normalizado. */
export type TitleVerdict = "encaja" | "quizas" | "no";
export type TitleVerdicts = Record<string, TitleVerdict>;
export const titleKey = (t: string) => fold(t).replace(/\s+/g, " ").trim().slice(0, 160);
const VERDICT_POINTS: Record<TitleVerdict, number> = { encaja: 20, quizas: 5, no: -15 };
/** Por debajo de esto no se muestra como relevante aunque haya lugar en su empresa. */
export const MIN_RELEVANCE = 40;

const GENERIC = /\b(unsolicited|general application|open application|spontaneous application|talent (pool|community|network)|future opportunit|join our talent|candidatura espont|postulaci[oó]n espont|base de datos de talento|apply here if)/i;

const STOP = new Set(["and", "or", "of", "the", "a", "an", "for", "to", "in", "at", "y", "de", "del", "la", "el", "en", "para", "con", "senior", "sr", "jr", "junior", "lead", "head", "manager", "director", "i", "ii", "iii", "remote", "hybrid"]);
const tokens = (s: string) => fold(s).replace(/[^a-z0-9]+/g, " ").split(" ").filter((t) => t.length > 1 && !STOP.has(t));

/** Cuánto se parece el título a alguno de los puestos que busca la persona (0 a 1). */
export function titleSimilarity(title: string, targets: string[]): number {
  const t = new Set(tokens(title));
  if (!t.size) return 0;
  let best = 0;
  for (const target of targets) {
    const g = new Set(tokens(target));
    if (!g.size) continue;
    const inter = [...g].filter((x) => t.has(x)).length;
    // Cobertura de lo buscado (que «Growth Marketing Lead» cubra «growth marketing») más un poco de precisión.
    best = Math.max(best, 0.75 * (inter / g.size) + 0.25 * (inter / t.size));
  }
  return best;
}

export type TriageContext = {
  profile: MatchProfile;
  prefs: MatchPrefs;
  settings: RadarSettings;
  homeCountry: string | null;
  /** Clasificación de títulos con IA (caché). Sin ella, el corte es sólo por reglas. */
  verdicts?: TitleVerdicts;
  /** Lo que marcó la persona por título (descartar = «no», rescatar = «encaja»). Pesa más que la IA. */
  feedback?: TitleVerdicts;
  /** Frases que se repiten en lo que descartó (3 o más veces): bajan la relevancia de títulos parecidos. */
  learned?: string[];
};

const BIGRAM_MIN = 3;
/** Frases de dos palabras que aparecen en 3 o más títulos descartados y en ninguno rescatado. */
export function learnedPhrases(feedback: TitleVerdicts = {}): string[] {
  const count = new Map<string, number>();
  const kept = new Set<string>();
  for (const [title, v] of Object.entries(feedback)) {
    const t = tokens(title);
    const grams = new Set(t.slice(1).map((w, i) => `${t[i]} ${w}`));
    for (const g of grams) {
      if (v === "no") count.set(g, (count.get(g) ?? 0) + 1);
      else kept.add(g);
    }
  }
  return [...count].filter(([g, n]) => n >= BIGRAM_MIN && !kept.has(g)).map(([g]) => g);
}

type Geo = { tier: "ok" | "a_verificar" | "descartada"; code?: TriageCode; reason: string; known: boolean };

const name = (c: string) => COUNTRY_NAMES_ES[c] ?? c;

const US_STATES = "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY";
const US_STATE_NAMES = /\b(alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|midwest|silicon valley|bay area)\b/i;
/** EE. UU. por estado («Memphis, TN», «Remote - OH», «US - Remote», «Texas»), que el listado de países no ve. */
export function looksUS(location: string): boolean {
  return new RegExp(`(,|-|–|\\(|^)\\s*(${US_STATES})\\b(?![a-z])`).test(location) || /\b(US|USA|U\.S\.)\b/.test(location) || US_STATE_NAMES.test(location);
}
const regionCountries = (rs: Region[]) => rs.filter((r) => r !== "GLOBAL").flatMap((r) => REGION_COUNTRIES[r as Exclude<Region, "GLOBAL">]);

/** Ubicación y modalidad contra dónde vive la persona y lo que declaró (mudarse, solo remoto). */
export function geoFit(job: Pick<JobOpening, "location" | "remoteType" | "title">, ctx: Pick<TriageContext, "settings" | "homeCountry">, priority: Priority | null = null): Geo {
  const home = ctx.homeCountry;
  const loc = fold(job.location);
  const remote = job.remoteType === "remoto" || /\b(remote|remoto|anywhere)\b/.test(loc);
  const hybrid = !remote && (job.remoteType === "hibrido" || /\b(hybrid|hibrido)\b/.test(loc));
  const where = placesIn(`${job.location} ${job.title}`);
  const found = where.countries.length ? where.countries : looksUS(job.location) ? ["US"] : [];
  const countries = found.length ? found : remote ? regionCountries(where.regions) : [];
  const el = ctx.settings.eligibility;
  if (!home) return { tier: "ok", reason: "Sin país de residencia: no se filtra por ubicación", known: false };
  const inHome = countries.includes(home) || (home === "EU" && countries.some((c) => EU.includes(c)));

  if (remote) {
    if (!countries.length || inHome) return { tier: "ok", reason: countries.length ? `Remoto desde ${name(home)}` : "Remoto sin restricción de país", known: true };
    return { tier: "a_verificar", code: "remoto_otro_pais", reason: `Remoto sólo desde ${countries.slice(0, 3).map(name).join(", ")}`, known: true };
  }
  if (el.remote === "solo_remoto") return { tier: "descartada", code: "ubicacion", reason: `${hybrid ? "Híbrido" : "Presencial"}${job.location ? ` en ${job.location}` : ""} y buscás sólo remoto`, known: true };
  // Presencial en una ciudad que no reconocemos: puede no ser donde vivís, hay que mirarla.
  if (!countries.length) return job.location ? { tier: "a_verificar", code: "ubicacion", reason: `No pudimos saber de qué país es «${job.location}»`, known: false } : { tier: "ok", reason: "El aviso no dice la ubicación", known: false };
  if (inHome) return { tier: "ok", reason: `${hybrid ? "Híbrido" : "Presencial"} en ${name(home)}`, known: true };
  // Fuera de donde vive: sólo si marcó que se muda y puede trabajar ahí.
  const authorized = countries.some((c) => el.authorizedCountries.includes(c) || (el.authorizedCountries.includes("EU") && EU.includes(c)));
  const what = `${hybrid ? "Híbrido" : "Presencial"} en ${job.location || countries.map(name).join(", ")}`;
  if (el.relocation === "si" && authorized) return { tier: "ok", reason: `${what}: declaraste que te mudás`, known: true };
  // Sin permiso, pero aceptó visa para la prioridad de esta empresa: se decide leyendo el aviso (motor de match).
  if (!authorized && visaApplies(el, priority, countries)) return { tier: "a_verificar", code: "visa", reason: `${what}: con visa tramitada por la empresa, falta leer el aviso`, known: true };
  if (el.relocation === "si") return { tier: "a_verificar", code: "ubicacion", reason: `${what}: te mudarías, pero no declaraste permiso para trabajar ahí`, known: true };
  return { tier: "descartada", code: "ubicacion", reason: `${what}; vivís en ${name(home)}`, known: true };
}

function targetsOf(profile: MatchProfile, prefs: MatchPrefs): string[] {
  return [...prefs.rolesDeseados, profile.headline, ...profile.titles.slice(0, 4)].filter((t) => t && t.trim());
}

function familiesOf(profile: MatchProfile, prefs: MatchPrefs): Set<RoleFamily> {
  return new Set(targetsOf(profile, prefs).map(familyFromTitle).filter((f) => f !== "otros"));
}

const PRIORITY_POINTS: Record<string, number> = { P1: 10, P2: 6, P3: 3, null: 0 };

/** Clasifica una vacante. `priority`: la de la empresa para la persona. */
export function triageJob(job: JobOpening, ctx: TriageContext, priority: Priority | null, now = Date.now()): Triage {
  const { profile, prefs } = ctx;
  if (GENERIC.test(job.title)) return { tier: "descartada", code: "generico", reason: "Aviso genérico (postulación espontánea o base de talento)", relevance: 0 };

  const geo = geoFit(job, ctx, priority);
  const extracted = extract({ title: job.title, descriptionText: "", department: job.department });
  const fam = extracted.family.value;
  const fams = familiesOf(profile, prefs);
  const pl = postingLevel(job.title, extracted, "");
  const range = targetRange(prefs, profile);

  // Puntaje de relevancia (0-100): parecido del título, área, nivel, prioridad de la empresa y novedad.
  const sim = titleSimilarity(job.title, targetsOf(profile, prefs));
  const famPts = fam !== "otros" && fams.has(fam) ? 20 : fam === "otros" ? 6 : 0;
  const ls = levelScore(pl, range);
  const published = Date.parse(job.publishedAt ?? job.firstSeenAt);
  const fresh = Number.isFinite(published) && now - published < 30 * 86_400_000 ? 5 : 0;
  const key = titleKey(job.title);
  const marked = ctx.feedback?.[key];
  const verdict = marked ?? ctx.verdicts?.[key];
  const toks = tokens(job.title);
  const bigrams = new Set(toks.slice(1).map((w, i) => `${toks[i]} ${w}`));
  const learned = !marked && verdict !== "encaja" ? (ctx.learned ?? []).find((g) => bigrams.has(g)) : undefined;
  const relevance = Math.round(Math.max(0, Math.min(100, sim * 50 + famPts + (ls ?? 0.5) * 15 + PRIORITY_POINTS[String(priority)] + fresh + (verdict ? VERDICT_POINTS[verdict] : 0) - (learned ? 20 : 0))));

  if (geo.tier === "descartada") return { tier: "descartada", code: geo.code ?? "ubicacion", reason: geo.reason, relevance };
  // Área distinta (salvo que esté buscando un cambio de carrera y el título se parezca a lo que busca).
  // Si la IA dice que el título encaja, no se descarta por área aunque las reglas lo vean distinto.
  if (verdict !== "encaja" && prefs.carrera !== "cambio" && (functionMismatch(job.title, profile, prefs) || (fams.size > 0 && fam !== "otros" && !fams.has(fam))) && sim < 0.5) {
    return { tier: "descartada", code: "area", reason: `Área distinta: ${FAMILY_LABEL[fam] ?? fam}`, relevance };
  }
  if (levelVerdict(pl, range).action === "excluir") return { tier: "descartada", code: "nivel", reason: `Nivel fuera de tu rango: ${pl.level ? SENIORITY_LABEL[pl.level] : "?"}`, relevance };
  const onTarget = verdict === "encaja" || (verdict !== "no" && (sim >= 0.25 || famPts === 20));
  if (marked === "no" && geo.tier === "ok") return { tier: "otras", code: null, reason: "Descartaste una vacante con este título", relevance, onTarget: false };
  if (verdict === "no" && geo.tier === "ok") return { tier: "otras", code: null, reason: "La IA lo ve lejos de los puestos que buscás", relevance, onTarget: false };
  if (learned && geo.tier === "ok") return { tier: "otras", code: null, reason: `Parecida a vacantes que descartaste («${learned}»)`, relevance, onTarget: false };
  if (geo.tier === "a_verificar") return { tier: "a_verificar", code: geo.code ?? null, reason: geo.reason, relevance, onTarget };
  return { tier: "otras", code: null, reason: geo.reason, relevance, onTarget };
}

export type TriageSummary = {
  open: number;
  relevante: number;
  otras: number;
  a_verificar: number;
  descartadas: Record<TriageCode, number>;
  /** false: no se sabe dónde vive la persona y no se filtró por ubicación. */
  homeKnown: boolean;
};

/**
 * Clasifica todas y elige las relevantes: las que pasan los filtros, con relevancia mínima, hasta 20 por empresa.
 * `kept`: las que la persona rescató («Esto sí me interesa») quedan relevantes siempre.
 */
export function triageAll(
  jobs: JobOpening[],
  ctx: TriageContext,
  priorityOf: (companyId: string) => Priority | null,
  opts: { kept?: Set<string>; perCompany?: number; now?: number; visa?: Map<string, VisaVerdict> } = {},
): { byId: Map<string, Triage>; summary: TriageSummary } {
  const byId = new Map<string, Triage>();
  const perCompany = opts.perCompany ?? RELEVANT_PER_COMPANY;
  const pass = new Map<string, { id: string; relevance: number }[]>();
  const summary: TriageSummary = { open: jobs.length, relevante: 0, otras: 0, a_verificar: 0, descartadas: { ubicacion: 0, remoto_otro_pais: 0, area: 0, nivel: 0, generico: 0, visa: 0 }, homeKnown: !!ctx.homeCountry };
  for (const j of jobs) {
    const t = triageJob(j, ctx, priorityOf(j.companyId), opts.now);
    if (opts.kept?.has(j.id)) {
      byId.set(j.id, { ...t, tier: "relevante", reason: "La marcaste como de interés" });
      continue;
    }
    // Vía con visa ya evaluada con el texto del aviso: elegible (sube a relevante) o descartada con su motivo.
    const v = t.code === "visa" ? opts.visa?.get(j.id) : undefined;
    if (v && (v.status === "offered" || v.status === "probable")) {
      byId.set(j.id, { ...t, tier: "relevante", reason: VISA_LABEL[v.status] });
      continue;
    }
    if (v && (v.status === "excluded" || v.status === "us_person")) {
      byId.set(j.id, { ...t, tier: "descartada", reason: v.status === "us_person" ? "Exige ser U.S. person, ciudadanía o habilitación de seguridad (no se resuelve con visa)" : "El aviso dice que no tramita visa" });
      continue;
    }
    if (v) {
      byId.set(j.id, { ...t, reason: `${t.reason.replace(/, falta leer el aviso$/, "")}: el aviso no dice si tramita visa` });
      continue;
    }
    byId.set(j.id, t);
    if (t.tier === "otras" && t.onTarget && t.relevance >= MIN_RELEVANCE) pass.set(j.companyId, [...(pass.get(j.companyId) ?? []), { id: j.id, relevance: t.relevance }]);
  }
  for (const list of pass.values()) {
    list.sort((a, b) => b.relevance - a.relevance);
    for (const { id } of list.slice(0, perCompany)) byId.set(id, { ...byId.get(id)!, tier: "relevante" });
  }
  for (const t of byId.values()) {
    if (t.tier === "descartada") summary.descartadas[t.code ?? "area"]++;
    else summary[t.tier]++;
  }
  return { byId, summary };
}
