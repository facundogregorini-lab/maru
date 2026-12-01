import type { Board } from "./connectors";
import { boardIdFor } from "./directory";
import type { CompanySource } from "../radar/types";

/**
 * Bolsas del Radar que alimentan el inventario de Match (pedido del dueño, 01/12/2026).
 *
 * scripts/radar-boards.ts lee de Upstash las empresas que alguien sigue en el Radar y su bolsa verificada, y las
 * escribe en data/match/radar-boards.json (sólo empresa y bolsa: nunca quién la sigue). La sincronización diaria
 * las suma a las del directorio. De estas bolsas entran sólo los avisos que se pueden tomar desde Argentina
 * (eligibility «elegible»): una empresa de Estados Unidos con miles de avisos presenciales no infla el inventario.
 */

export type RadarBoardEntry = { name: string; sourceId: Board["sourceId"]; slug: string; region?: "us" | "eu" };
export type RadarBoardsFile = { generatedAt: string; boards: RadarBoardEntry[] };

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
