import { fold } from "../identity";
import type { EligibilityStatus, JobOpening, Priority, RadarEligibilityPrefs, SponsorshipInfo, VisaVerdict } from "../types";
import { DEFAULT_VISA_COUNTRIES, VISA_LABEL, sponsorshipSignal, visaApplies } from "./visa";

/**
 * Elegibilidad por reglas, sólo con lo que la persona declaró (países donde puede trabajar, relocalización,
 * modalidad) y lo que dice el aviso. Nunca se infiere nacionalidad ni permiso. Sin atributos protegidos.
 * - blocked: un excluyente confirmado (no se compensa con score).
 * - needs_verification: falta un dato para saberlo.
 */

export const EU = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT", "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE"];

const PLACES: [RegExp, string][] = [
  [/\b(united states|usa|u\.s\.a?\.?|estados unidos|san francisco|new york|nyc|seattle|boston|austin|chicago|los angeles|denver|atlanta|miami|washington,? d\.?c|palo alto|mountain view|menlo park|sunnyvale|san jose|san mateo|redwood city|cupertino|oakland|brooklyn)\b/, "US"],
  [/,\s*(ca|ny|wa|tx|ma|il|co|ga|fl|or|nc|va|nj|pa|az|ut|mn)\b/, "US"],
  [/\b(canada|canadá|toronto|vancouver|montreal|ottawa)\b/, "CA"],
  [/\b(united kingdom|uk|england|london|londres|manchester|edinburgh|scotland)\b/, "GB"],
  [/\b(ireland|irlanda|dublin)\b/, "IE"],
  [/\b(france|francia|paris|parís|lyon)\b/, "FR"],
  [/\b(germany|alemania|deutschland|berlin|munich|münchen|munchen|hamburg|frankfurt|bremen|cologne|köln)\b/, "DE"],
  [/\b(spain|españa|espana|madrid|barcelona|valencia|elche|sevilla)\b/, "ES"],
  [/\b(portugal|lisbon|lisboa|porto)\b/, "PT"],
  [/\b(netherlands|países bajos|paises bajos|amsterdam|rotterdam)\b/, "NL"],
  [/\b(italy|italia|milan|milano|rome|roma)\b/, "IT"],
  [/\b(switzerland|suiza|zurich|zürich|geneva)\b/, "CH"],
  [/\b(sweden|suecia|stockholm)\b/, "SE"],
  [/\b(poland|polonia|warsaw|krakow)\b/, "PL"],
  [/\b(finland|finlandia|helsinki|espoo)\b/, "FI"],
  [/\b(denmark|copenhagen)\b/, "DK"],
  [/\b(argentina|buenos aires|caba|córdoba|cordoba|rosario|mendoza)\b/, "AR"],
  [/\b(brazil|brasil|são paulo|sao paulo|rio de janeiro|belo horizonte)\b/, "BR"],
  [/\b(chile|santiago de chile)\b/, "CL"],
  [/\b(uruguay|montevideo)\b/, "UY"],
  [/\b(colombia|bogotá|bogota|medellín|medellin)\b/, "CO"],
  [/\b(mexico|méxico|ciudad de méxico|cdmx|guadalajara|monterrey)\b/, "MX"],
  [/\b(peru|perú|lima)\b/, "PE"],
  [/\b(india|bangalore|bengaluru|hyderabad|mumbai|delhi)\b/, "IN"],
  [/\b(singapore|singapur)\b/, "SG"],
  [/\b(japan|japón|tokyo|tokio)\b/, "JP"],
  [/\b(australia|sydney|melbourne)\b/, "AU"],
  [/\b(korea|seoul)\b/, "KR"],
  [/\b(israel|tel aviv)\b/, "IL"],
  [/\b(uae|dubai|abu dhabi)\b/, "AE"],
];

const REGIONS: [RegExp, Region][] = [
  [/\b(worldwide|anywhere|global|globally|remote first|any location|cualquier lugar|todo el mundo)\b/, "GLOBAL"],
  [/\b(emea)\b/, "EMEA"],
  [/\b(europe|europa|eu)\b/, "EU"],
  [/\b(latam|latin america|latinoamerica|latinoamérica|south america|southern cone|cono sur)\b/, "LATAM"],
  [/\b(americas|amer)\b/, "AMERICAS"],
  [/\b(apac|asia|asean|sea|southeast asia)\b/, "APAC"],
  [/\b(north america|norteamerica)\b/, "NA"],
];
export type Region = "GLOBAL" | "EMEA" | "EU" | "LATAM" | "AMERICAS" | "APAC" | "NA";
const LATAM = ["AR", "BR", "CL", "UY", "CO", "MX", "PE", "PY", "BO", "EC", "VE", "CR", "PA", "GT"];
export const REGION_COUNTRIES: Record<Exclude<Region, "GLOBAL">, string[]> = {
  EMEA: [...EU, "GB", "CH", "NO", "IL", "AE"],
  EU,
  LATAM,
  AMERICAS: [...LATAM, "US", "CA"],
  APAC: ["IN", "SG", "JP", "AU", "KR"],
  NA: ["US", "CA", "MX"],
};

export function placesIn(text: string): { countries: string[]; regions: Region[] } {
  const t = ` ${fold(text)} `;
  const countries = [...new Set(PLACES.filter(([re]) => re.test(t)).map(([, c]) => c))];
  const regions = [...new Set(REGIONS.filter(([re]) => re.test(t)).map(([, r]) => r))];
  return { countries, regions };
}

const AUTH_COUNTRY: [RegExp, string][] = [
  [/(authori[sz]ed|eligible|legally (able|permitted)|right) to work in (the )?(u\.?s\.?a?|united states)/, "US"],
  [/(authori[sz]ed|eligible|right) to work in (the )?(uk|united kingdom)/, "GB"],
  [/(authori[sz]ed|eligible|right) to work in canada/, "CA"],
  [/(authori[sz]ed|eligible|right) to work in (the )?(eu|european union|europe)/, "EU"],
];
const CITIZEN = /\b(u\.?s\.? citizen(s|ship)?( only| required| is required)|must be a (u\.?s\.? )?citizen|security clearance|secret clearance|ts\/sci|itar)\b/;
const NO_SPONSOR = /\b((not|unable to|cannot|can't|won't|will not|do not|does not) (provide|offer|sponsor)( visa)? (visa |work )?sponsorship|sponsorship is not available|no (visa )?sponsorship)\b/;

const covers = (authorized: string[], country: string) => authorized.includes(country) || (authorized.includes("EU") && EU.includes(country));

export type EligibilityResult = { status: EligibilityStatus; evidence: string[]; location: { known: boolean; score: number | null; evidence: string[] }; visa?: VisaVerdict };

/** Para la vía con visa: la prioridad de la empresa para la persona y qué tan probable es que tramite visa. */
export type VisaContext = { priority: Priority | null; sponsorship: SponsorshipInfo | null };

/** Clave de lo que decide la vía con visa sin mirar el aviso: si cambia, hay que volver a evaluarlo. */
export const visaKey = (prefs: Pick<RadarEligibilityPrefs, "visaSponsorship" | "visaCountries">, sponsorship: SponsorshipInfo | null) =>
  `${prefs.visaSponsorship ?? "no"}|${(prefs.visaCountries?.length ? prefs.visaCountries : DEFAULT_VISA_COUNTRIES).join(",")}|${sponsorship?.likelihood ?? "desconocida"}`;

export function eligibilityFor(job: Pick<JobOpening, "location" | "remoteType" | "title">, description: string, prefs: RadarEligibilityPrefs, visaCtx?: VisaContext): EligibilityResult {
  const desc = fold(description.slice(0, 10_000));
  const where = placesIn(`${job.location} ${job.title}`);
  const remote = job.remoteType === "remoto" || /\bremote|remoto\b/.test(fold(job.location));
  const hybrid = job.remoteType === "hibrido" || /\bhybrid|hibrido\b/.test(fold(job.location));
  const onsite = !remote && !hybrid && job.remoteType === "presencial";
  const declared = prefs.authorizedCountries;
  const ev: string[] = [];
  const out = (status: EligibilityStatus, score: number | null, extra: string[] = [], visa?: VisaVerdict): EligibilityResult => ({ status, evidence: [...ev, ...extra], location: { known: score !== null, score, evidence: [...ev, ...extra] }, ...(visa ? { visa } : {}) });

  // Exigencias legales que dice el aviso.
  const citizen = CITIZEN.test(desc);
  const authReq = AUTH_COUNTRY.filter(([re]) => re.test(desc)).map(([, c]) => c);
  const noSponsor = NO_SPONSOR.test(desc);

  if (prefs.remote === "solo_remoto" && onsite) {
    ev.push(`El aviso es presencial (${job.location || "sin ciudad"}) y elegiste sólo remoto.`);
    return out("blocked", 0);
  }

  // País o región donde hay que estar (o tener permiso).
  let required: string[] = where.countries;
  const global = remote && where.regions.includes("GLOBAL") && !where.countries.length;
  if (remote && !where.countries.length) {
    const regionCountries = where.regions.filter((r) => r !== "GLOBAL").flatMap((r) => REGION_COUNTRIES[r as Exclude<Region, "GLOBAL">]);
    required = regionCountries;
  }
  if (authReq.length) required = [...new Set(authReq.flatMap((c) => (c === "EU" ? EU : [c])))];

  // ¿Aceptó visa para esta empresa y alguno de los países que pide? Sólo cuenta si no declaró permiso ahí.
  const visaOn = (countries: string[]) => !!visaCtx && visaApplies(prefs, visaCtx.priority, countries) && !countries.some((c) => covers(declared, c));
  const key = visaCtx ? visaKey(prefs, visaCtx.sponsorship) : "";

  if (citizen) {
    ev.push("El aviso exige ciudadanía o una habilitación de seguridad.");
    const s = visaOn(required) ? sponsorshipSignal(description) : null;
    return out("blocked", 0, s?.evidence ? [`No se resuelve con una visa: «${s.evidence}»`] : [], s ? { status: "us_person", evidence: s.evidence, key } : undefined);
  }

  if (global && !authReq.length) {
    ev.push("Remoto sin restricción de país según la fuente.");
    return out("eligible", 100);
  }
  if (!required.length) {
    ev.push(job.location ? `No pudimos saber de qué país es «${job.location}».` : "El aviso no dice la ubicación.");
    return out("needs_verification", null);
  }
  if (!declared.length) {
    ev.push(`Pide estar en ${listCountries(required)} y no declaraste dónde podés trabajar (Automatización).`);
    return out("needs_verification", null);
  }
  const home = prefs.homeCountry ?? null;
  const atHome = !!home && (required.includes(home) || (home === "EU" && required.some((c) => EU.includes(c))));
  const authorized = required.some((c) => covers(declared, c));
  const homeName = home ? (COUNTRY_NAMES_ES[home] ?? home) : "";
  const mode = remote ? "Remoto" : hybrid ? "Híbrido" : onsite ? "Presencial" : "Con oficina";

  if (authReq.length && !authReq.some((c) => covers(declared, c))) {
    // Con visa aceptada: si el mismo aviso dice que la tramita, el permiso se resuelve con la visa.
    const authCountries = authReq.flatMap((c) => (c === "EU" ? EU : [c]));
    if (visaOn(authCountries)) {
      const s = sponsorshipSignal(description);
      if (s.signal === "sponsorship_offered") {
        ev.push(`Pide permiso de trabajo en ${listCountries(authReq)}; ${VISA_LABEL.offered.toLowerCase()}: «${s.evidence}»`);
        return out("eligible", 60, [], { status: "offered", evidence: s.evidence, key });
      }
      ev.push(`Pide permiso de trabajo en ${listCountries(authReq)}, que no está entre los países que declaraste${s.evidence ? `: «${s.evidence}»` : ""}.`);
      return out("blocked", 0, [], { status: s.signal === "us_person_required" ? "us_person" : "excluded", evidence: s.evidence, key });
    }
    ev.push(`Pide permiso de trabajo en ${listCountries(authReq)}, que no está entre los países que declaraste.`);
    return out("blocked", 0);
  }

  if (remote) {
    // Un remoto restringido a un país casi siempre exige vivir ahí.
    if (home && !atHome) {
      ev.push(`Remoto, pero sólo desde ${listCountries(required)} (vivís en ${homeName}): hay que confirmar si contratan desde ahí.`);
      return out("needs_verification", 40);
    }
    if (authorized) {
      ev.push(`Remoto desde ${listCountries(required.filter((c) => covers(declared, c)))}, donde declaraste que podés trabajar.`);
      return out("eligible", 100);
    }
    ev.push(`Remoto restringido a ${listCountries(required)}: hay que confirmar si contratan desde donde podés trabajar.`);
    return out("needs_verification", 40);
  }

  // Presencial, híbrido o sin modalidad informada: importa dónde vivís.
  if (atHome && authorized) {
    const score = hybrid ? (prefs.remote === "solo_remoto" ? 50 : 90) : prefs.remote === "cualquiera" ? 85 : prefs.remote === "remoto_o_hibrido" ? 55 : 70;
    ev.push(`${mode} en ${listCountries(required.filter((c) => c === home || covers(declared, c)))}, donde vivís y podés trabajar.`);
    return out(prefs.remote === "remoto_o_hibrido" && onsite ? "needs_verification" : "eligible", score);
  }
  if (!home) {
    ev.push(`${mode} en ${listCountries(required)}. Contanos en Automatización dónde vivís para saber si implica mudarte.`);
    return out("needs_verification", authorized ? 50 : 30);
  }
  if (atHome && !authorized) {
    ev.push(`${mode} en ${homeName}, pero no declaraste que podés trabajar ahí.`);
    return out("needs_verification", 40);
  }
  // Implica mudarse sin permiso, pero aceptó visa tramitada por la empresa (vale como «me mudaría»).
  if (!authorized && visaOn(required)) {
    const s = sponsorshipSignal(description);
    const where = `${mode} en ${listCountries(required)}: implica mudarte desde ${homeName} con visa`;
    if (s.signal === "us_person_required") {
      ev.push(`${where}, pero el aviso exige ser «U.S. person» (ITAR/EAR), ciudadanía o una habilitación de seguridad: no se resuelve con visa. «${s.evidence}»`);
      return out("blocked", 0, [], { status: "us_person", evidence: s.evidence, key });
    }
    if (s.signal === "sponsorship_excluded") {
      ev.push(`${where}, pero el aviso dice que no tramita visa: «${s.evidence}»`);
      return out("blocked", 0, [], { status: "excluded", evidence: s.evidence, key });
    }
    if (s.signal === "sponsorship_offered") {
      ev.push(`${where}. ${VISA_LABEL.offered}: «${s.evidence}»`);
      return out("eligible", 60, [], { status: "offered", evidence: s.evidence, key });
    }
    const sp = visaCtx!.sponsorship;
    if (sp?.likelihood === "alta") {
      const from = `${sp.source === "manual" ? "lo cargaste en la ficha" : "estimado"}${sp.evidence ? `: ${sp.evidence}` : ""}`;
      ev.push(`${where}. ${VISA_LABEL.probable}: el aviso no lo dice y la empresa suele tramitarla (${from}).`);
      return out("eligible", 50, [], { status: "probable", evidence: from, key });
    }
    ev.push(`${where}: el aviso no dice si tramita visa y no sabemos si la empresa suele hacerlo (podés cargarlo en su ficha).`);
    return out("needs_verification", 25, [], { status: "unknown", evidence: "", key });
  }
  if (prefs.relocation === "no") {
    ev.push(`${mode} en ${listCountries(required)}: vivís en ${homeName} y declaraste que no te mudarías.`);
    return out("blocked", 0);
  }
  if (!authorized) {
    ev.push(`${mode} en ${listCountries(required)}: implica mudarte desde ${homeName} y no declaraste permiso para trabajar ahí${noSponsor ? " (el aviso dice que no patrocinan visas)" : ""}.`);
    return out("needs_verification", 25);
  }
  if (prefs.relocation === "si") {
    ev.push(`${mode} en ${listCountries(required)}: implica mudarte desde ${homeName}; declaraste que podés trabajar ahí y que te mudarías.`);
    return out("eligible", 60);
  }
  ev.push(`${mode} en ${listCountries(required)}: implica mudarte desde ${homeName}. Confirmá si te interesa.`);
  return out("needs_verification", 40);
}

export const COUNTRY_NAMES_ES: Record<string, string> = { US: "Estados Unidos", CA: "Canadá", GB: "Reino Unido", IE: "Irlanda", FR: "Francia", DE: "Alemania", ES: "España", PT: "Portugal", NL: "Países Bajos", IT: "Italia", CH: "Suiza", SE: "Suecia", PL: "Polonia", FI: "Finlandia", DK: "Dinamarca", AR: "Argentina", BR: "Brasil", CL: "Chile", UY: "Uruguay", CO: "Colombia", MX: "México", PE: "Perú", IN: "India", SG: "Singapur", JP: "Japón", AU: "Australia", KR: "Corea", IL: "Israel", AE: "Emiratos Árabes", EU: "la Unión Europea" };
function listCountries(cs: string[]): string {
  const uniq = [...new Set(cs)];
  if (uniq.length > 4) return uniq.every((c) => EU.includes(c)) ? "la Unión Europea" : `${uniq.slice(0, 3).map((c) => COUNTRY_NAMES_ES[c] ?? c).join(", ")} y otros`;
  return uniq.map((c) => COUNTRY_NAMES_ES[c] ?? c).join(", ");
}
