import { takeCounter } from "@/lib/db";
import { exploreCompanies } from "@/lib/radar/enrich";
import { fold } from "@/lib/radar/identity";
import { json, radarRoute, readJson } from "@/lib/radar/http";
import { listTargets } from "@/lib/radar/service";

/**
 * Explorar empresas nuevas con IA. POST {sector?, prompt} → hasta 12 empresas reales que la persona no sigue,
 * con motivo. No agrega nada: la persona elige cuáles sumar (POST /api/radar/empresas con verify).
 */

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const DAILY = 40;

export const POST = radarRoute(async ({ req, uid }) => {
  const body = await readJson(req);
  const prompt = typeof body.prompt === "string" ? body.prompt.replace(/\s+/g, " ").trim().slice(0, 600) : "";
  const sector = typeof body.sector === "string" && body.sector.trim() && body.sector !== "Todas" ? body.sector.trim().slice(0, 40) : null;
  if (!prompt && !sector) return json({ error: "Contá qué tipo de empresas buscás.", code: "BAD_REQUEST" }, 400);
  const wait = await takeCounter(`maru:radar:v1:u:${uid}:explorar`, DAILY, 86_400_000);
  if (wait) return json({ error: `Llegaste a las ${DAILY} búsquedas de hoy. Probá mañana.`, code: "LIMIT" }, 429);
  const { items } = await listTargets(uid);
  const inSector = sector ? items.filter((v) => [...v.company.industries, ...v.target.tags].some((t) => fold(t) === fold(sector))) : items;
  const examples = inSector.map((v) => v.company.name);
  const exclude = items.flatMap((v) => [v.company.name, ...(v.company.canonicalDomain ? [v.company.canonicalDomain] : [])]);
  try {
    const results = await exploreCompanies({ sector, prompt: prompt || `Empresas de ${sector}`, examples, exclude });
    return json({ results });
  } catch (err) {
    if (err instanceof Error && err.message === "NO_AI") return json({ error: "La búsqueda con IA no está disponible en este momento.", code: "NO_AI" }, 503);
    console.error("[radar] explorar", err instanceof Error ? err.name : "error");
    return json({ error: "No pudimos buscar empresas. Probá de nuevo en un momento.", code: "AI_ERROR" }, 502);
  }
});
