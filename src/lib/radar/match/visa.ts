import { fold } from "../identity";
import type { Priority, RadarEligibilityPrefs, SponsorshipInfo, SponsorshipLikelihood, VisaSignal } from "../types";

/**
 * Visa tramitada por la empresa (pedido del dueño, 01/12/2026). La persona no tiene permiso de trabajo en el país del
 * aviso, pero acepta mudarse si la empresa le tramita la visa (sólo para empresas P1, o P1 y P2). Para decidir se usa
 * lo que dice el aviso (detector de abajo) y, si no dice nada, qué tan probable es que esa empresa la tramite.
 * Nunca se infiere nacionalidad ni permiso: sólo cuenta lo que la persona declaró.
 */

export const DEFAULT_VISA_COUNTRIES = ["US", "CA", "GB"];

/** ITAR/EAR, «U.S. person», ciudadanía obligatoria o habilitación de seguridad: no se resuelve con una visa. */
const US_PERSON: RegExp[] = [
  /\bu\.?\s?s\.? persons?\b/,
  /\bitar\b/,
  /\bexport administration regulations\b|\(ear\)|\bitar\s*\/\s*ear\b|\bear\s*\/\s*itar\b/,
  /\b(u\.?\s?s\.?|united states) citizen(s|ship)?\b[^.]{0,40}\b(required|only|is required|must)\b/,
  /\bmust (be|hold) (a )?(u\.?\s?s\.?|united states) citizen(ship)?\b/,
  /\brequires? (u\.?\s?s\.?|united states) citizenship\b/,
  /\b(security|secret|top secret|active|government) clearance\b|\bts\s*\/\s*sci\b/,
  /\bciudadan(ia|o|a) (estadounidense|de (los )?estados unidos)\b/,
  /\bpersona estadounidense\b|\bhabilitacion de seguridad\b/,
];

/** El aviso dice que no tramita visa o que exige permiso propio. */
const EXCLUDED: RegExp[] = [
  /\b(not|unable to|cannot|can't|can ?not|won't|will not|do not|does not|don't|doesn't|are unable to|is unable to|not able to) (currently )?(provide|offer|sponsor|support)( any)?( (employment|work|immigration))?( visas?)?( (sponsorship|visas?))?\b/,
  /\bsponsorship (is )?not (available|provided|offered|possible)\b/,
  /\bno (visa |immigration |employment )?sponsorship\b/,
  /\bwithout (the need for |requiring |requiring any |need of )?(current or future |any |visa |employer |employment |immigration )*sponsorship\b/,
  /\bnot eligible for (visa )?sponsorship\b/,
  /\bno (ofrecemos|brindamos|tramitamos|patrocinamos|podemos (ofrecer|tramitar|patrocinar))\b[^.]{0,40}\bvisas?\b/,
  /\bsin (necesidad de )?(patrocinio|tramite|tramitacion) de (la )?visa\b/,
  /\bno se (ofrece|tramita|patrocina|brinda)\b[^.]{0,30}\bvisa\b/,
];

/** El aviso dice que tramita o apoya visa o la reubicación. */
const OFFERED: RegExp[] = [
  /\bwe (do |can |will |may |are able to |happily |gladly )?(sponsor|support) (work |employment )?(visas?|immigration|h-?1b|relocation)\b/,
  /\bwe do sponsor\b/,
  /\bvisa sponsorship (is )?(available|provided|offered|possible)\b/,
  /\b(offer|offers|offering|provide|provides|providing) (visa |immigration )?sponsorship\b/,
  /\b(visa|immigration) (support|assistance|sponsorship) (is )?(available|provided|offered|included)\b/,
  /\brelocation (support|assistance|package|stipend|bonus)\b/,
  /\bhelp (you )?with (your )?(visa|relocation|immigration)\b/,
  /\b(ofrecemos|brindamos|tramitamos|patrocinamos)\b[^.]{0,30}\b(visas?|patrocinio)\b/,
  /\bpatrocinio de (la )?visa\b/,
  /\b(apoyo|ayuda|asistencia) (con|para|en) (la |el )?(visa|reubicacion|relocalizacion|mudanza|tramite migratorio)\b/,
  /\bpaquete de (reubicacion|relocalizacion)\b/,
];

const sentences = (text: string) =>
  text
    .slice(0, 20_000)
    // No corta después de iniciales («U.S. citizenship», «U.K. based»): un punto precedido por una sola letra.
    .split(/(?<=[!?]|(?<!\b[A-Za-z])\.)\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

/** Qué dice el aviso sobre visa, con la frase que lo muestra. Prioridad: U.S. person > no tramita > tramita. */
export function sponsorshipSignal(text: string): { signal: VisaSignal; evidence: string } {
  const list = sentences(text);
  const find = (res: RegExp[]) => list.find((s) => res.some((re) => re.test(fold(s))));
  const us = find(US_PERSON);
  if (us) return { signal: "us_person_required", evidence: clip(us) };
  const no = find(EXCLUDED);
  if (no) return { signal: "sponsorship_excluded", evidence: clip(no) };
  const yes = find(OFFERED);
  if (yes) return { signal: "sponsorship_offered", evidence: clip(yes) };
  return { signal: "unknown", evidence: "" };
}

const clip = (s: string) => (s.length > 240 ? `${s.slice(0, 237)}…` : s);

/** La persona aceptó visa para esta prioridad y alguno de estos países está entre los que eligió. */
export function visaApplies(prefs: Pick<RadarEligibilityPrefs, "visaSponsorship" | "visaCountries">, priority: Priority | null, countries: string[]): boolean {
  const mode = prefs.visaSponsorship ?? "no";
  if (mode === "no" || !priority) return false;
  if (priority !== "P1" && !(mode === "p1_p2" && priority === "P2")) return false;
  const allowed = prefs.visaCountries?.length ? prefs.visaCountries : DEFAULT_VISA_COUNTRIES;
  return countries.some((c) => allowed.includes(c));
}

/** Lo que carga la persona pesa más que el estimado de una fuente pública. */
export function effectiveSponsorship(manual: SponsorshipInfo | undefined, estimated: SponsorshipInfo | undefined): SponsorshipInfo | null {
  if (manual && manual.likelihood !== "desconocida") return manual;
  return estimated ?? manual ?? null;
}

export const LIKELIHOOD_LABEL: Record<SponsorshipLikelihood, string> = { alta: "alta", media: "media", baja: "baja", desconocida: "desconocida" };

/** Etiquetas que ve la persona. */
export const VISA_LABEL = { offered: "Requiere visa (la empresa la tramita)", probable: "Visa probable, confirmar" } as const;
