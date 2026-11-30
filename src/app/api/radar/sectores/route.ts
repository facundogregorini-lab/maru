import { json, radarRoute, readJson } from "@/lib/radar/http";
import { RadarError, addSector, removeSector } from "@/lib/radar/service";

/** Sectores de Mis empresas. POST {name}: crea uno. DELETE {name}: lo quita (las empresas siguen en la lista). */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const nameOf = (body: Record<string, unknown>) => {
  if (typeof body.name !== "string") throw new RadarError("Falta el sector.", "BAD_REQUEST");
  return body.name;
};

export const POST = radarRoute(async ({ req, uid }) => json({ sectors: await addSector(uid, nameOf(await readJson(req))) }));
export const DELETE = radarRoute(async ({ req, uid }) => json({ sectors: await removeSector(uid, nameOf(await readJson(req))) }));
