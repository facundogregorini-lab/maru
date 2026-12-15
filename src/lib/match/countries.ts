import { fold } from "./text";

/** Nombre de país (en inglés o castellano) → código ISO-2. */
const COUNTRY_ISO: Record<string, string> = {
  argentina: "AR",
  chile: "CL",
  uruguay: "UY",
  paraguay: "PY",
  bolivia: "BO",
  peru: "PE",
  colombia: "CO",
  ecuador: "EC",
  venezuela: "VE",
  mexico: "MX",
  brazil: "BR",
  brasil: "BR",
  "costa rica": "CR",
  panama: "PA",
  guatemala: "GT",
  "united states": "US",
  "united states of america": "US",
  usa: "US",
  "estados unidos": "US",
  canada: "CA",
  spain: "ES",
  espana: "ES",
  "united kingdom": "GB",
  portugal: "PT",
  germany: "DE",
  france: "FR",
  italy: "IT",
  netherlands: "NL",
  ireland: "IE",
  poland: "PL",
  india: "IN",
  philippines: "PH",
  // Nombres en castellano, como los escribe la persona en sus preferencias.
  eeuu: "US",
  "ee uu": "US",
  "ee.uu.": "US",
  "ee. uu.": "US",
  "estados unidos de america": "US",
  "reino unido": "GB",
  inglaterra: "GB",
  alemania: "DE",
  francia: "FR",
  italia: "IT",
  "paises bajos": "NL",
  holanda: "NL",
  irlanda: "IE",
  polonia: "PL",
  suiza: "CH",
};

export function countryIso(name: string | null | undefined): string | null {
  if (!name) return null;
  const t = name.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return COUNTRY_ISO[fold(t)] ?? null;
}
