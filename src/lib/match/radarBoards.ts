import type { Board } from "./connectors";
import { boardIdFor } from "./directory";
import type { CompanySource } from "../radar/types";
import { sponsorshipSignal } from "../radar/match/visa";
import { classifyEligibility } from "./eligibility";
import type { NormalizedPosting } from "./types";

/**
 * Bolsas del Radar que alimentan el inventario de Match (pedido del dueño, 01/12/2026).
 *
 * scripts/radar-boards.ts lee de Upstash las empresas que alguien sigue en el Radar y su bolsa verificada, y las
 * escribe en data/match/radar-boards.json (sólo empresa y bolsa: nunca quién la sigue). La sincronización diaria
 * las suma a las del directorio. Los «por confirmar» entran, como en los portales globales: un remoto que no aclara
 * región no se pierde. Los «no elegibles» desde Argentina entran sólo si le sirven a quien se mudaría (ver
 * keepFromRadarBoard): el ranking los muestra a quien puso ese país o esa ciudad entre sus lugares.
 */

export type RadarBoardEntry = { name: string; sourceId: Board["sourceId"]; slug: string; region?: "us" | "eu" };
export type RadarBoardsFile = { generatedAt: string; boards: RadarBoardEntry[] };

/**
 * Qué avisos de una bolsa del Radar se guardan. Hasta el 15/12/2026 se descartaban todos los «no elegibles» y quien
 * se mudaría a Estados Unidos no veía ninguno de OpenAI (907 avisos, todos con sede en un país). Ahora entran, salvo
 * los que la persona no podría tomar mudándose: exigen ser «U.S. person» (ITAR, ciudadanía) o dicen que no tramitan
 * visa. Medido sobre las 171 bolsas del Radar: de 19.200 no elegibles quedan unos 11.000 (SpaceX, casi todo ITAR,
 * no suma ninguno), y como se guardan con un extracto de la descripción el inventario crece cerca de un 20%.
 */
export function keepFromRadarBoard(p: NormalizedPosting): boolean {
  if (classifyEligibility(p).status !== "no_elegible") return true;
  const { signal } = sponsorshipSignal(p.descriptionText);
  return signal !== "us_person_required" && signal !== "sponsorship_excluded";
}

/** Estados de una fuente del Radar que se pueden leer sola. */
const READABLE = new Set(["success", "verified_empty", "partial"]);

/** La bolsa de una fuente del Radar en el formato del directorio de Match, o null si Match no la sabe leer. */
export function entryFromRadarSource(s: CompanySource, name: string): RadarBoardEntry | null {
  if (!READABLE.has(s.status) || !s.externalBoardId) return null;
  const id = s.externalBoardId.trim();
  const base = { name: name.trim().slice(0, 120) || id };
  switch (s.provider) {
    case "greenhouse":
    case "lever":
      return { ...base, sourceId: s.provider, slug: id, region: s.region ?? "us" };
    case "ashby":
    case "smartrecruiters":
    case "recruitee":
    case "bamboohr":
    case "teamtailor":
      return { ...base, sourceId: s.provider, slug: id };
    case "workday": {
      // Radar: "tenant.wdN/sitio"; Match: "tenant.wdN.sitio".
      const m = id.match(/^([a-z0-9-]+)\.(wd\d{1,3})\/([A-Za-z0-9_-]{1,80})$/i);
      return m ? { ...base, sourceId: "workday", slug: `${m[1]}.${m[2]}.${m[3]}` } : null;
    }
    default:
      return null;
  }
}

/** Bolsas del Radar para sincronizar, sin las que ya están en el directorio (esas se leen enteras, como siempre). */
export function radarBoardsFrom(file: RadarBoardsFile | null, directoryBoardIds: Set<string>, enabled: Set<string>): Board[] {
  const out: Board[] = [];
  const seen = new Set(directoryBoardIds);
  for (const e of file?.boards ?? []) {
    if (!enabled.has(e.sourceId)) continue;
    const boardId = boardIdFor(e.sourceId, e.slug);
    if (seen.has(boardId)) continue;
    seen.add(boardId);
    out.push({ sourceId: e.sourceId, boardId, slug: e.slug, ...(e.region ? { region: e.region } : {}), company: e.name, onlyEligible: true });
  }
  return out;
}

/**
 * Avisos que el Radar ya leyó en páginas que Match no sabe leer (careers propias, Personio, Workable). Pedido del
 * dueño, 03/12/2026: que Mis empresas nutra Match. scripts/radar-boards.ts los escribe en data/match/radar-jobs.json
 * (sólo empresa y aviso: nunca quién la sigue) y la sync los suma como una bolsa por empresa, sin pedir nada a la red.
 */
export type RadarJobEntry = {
  id: string;
  title: string;
  url: string;
  location: string;
  remoteType: "remoto" | "hibrido" | "presencial" | "desconocido";
  department?: string;
  publishedAt: string | null;
  description?: string;
};
export type RadarJobsCompany = { key: string; name: string; jobs: RadarJobEntry[] };
export type RadarJobsFile = { generatedAt: string; companies: RadarJobsCompany[] };

/** Proveedores del Radar cuyos avisos se pasan tal cual: Match no tiene conector para ellos. */
export const RADAR_ONLY_PROVIDERS = new Set(["personio", "workable", "googlecareers", "jsonld", "embedded", "careers"]);

/** Si una fuente del Radar aporta sus avisos ya leídos (en vez de que Match lea su bolsa). */
export function radarOnlySource(s: CompanySource): boolean {
  return READABLE.has(s.status) && RADAR_ONLY_PROVIDERS.has(s.provider) && !entryFromRadarSource(s, "");
}

const DESC_MAX = 6000;

export function postingFromRadarJob(j: RadarJobEntry, company: string, boardId: string): NormalizedPosting {
  const description = (j.description ?? "").slice(0, DESC_MAX);
  return {
    sourceId: "radar",
    boardId,
    externalId: j.id,
    title: j.title,
    company,
    sourceUrl: j.url,
    applyUrl: j.url,
    linkRequired: false,
    descriptionText: description,
    descriptionComplete: description.length > 0 && description.length < DESC_MAX,
    locations: j.location ? [j.location] : [],
    countries: [],
    regionText: [],
    workplace: { value: j.remoteType, from: "fuente" },
    remoteFlag: j.remoteType === "remoto" ? true : j.remoteType === "desconocido" ? null : false,
    employmentType: null,
    ...(j.department ? { department: j.department } : {}),
    salary: null,
    publishedAt: j.publishedAt,
    updatedAt: null,
    expiresAt: null,
  };
}

/** Una bolsa por empresa con sus avisos ya cargados; fuera las que ya están en el directorio con el mismo id. */
export function radarJobBoardsFrom(file: RadarJobsFile | null, enabled: Set<string>, taken: Set<string> = new Set()): Board[] {
  if (!enabled.has("radar")) return [];
  const out: Board[] = [];
  for (const c of file?.companies ?? []) {
    const boardId = `radar:${c.key}`;
    if (taken.has(boardId) || !c.jobs.length) continue;
    taken.add(boardId);
    out.push({ sourceId: "radar", boardId, slug: c.key, company: c.name, onlyEligible: true, preloaded: c.jobs.map((j) => postingFromRadarJob(j, c.name, boardId)) });
  }
  return out;
}
