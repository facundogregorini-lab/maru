import { after } from "next/server";
import { usesPlanModel } from "@/lib/billing/server";
import { takeCounter } from "@/lib/db";
import { fold } from "@/lib/radar/identity";
import { json, radarRoute, readJson } from "@/lib/radar/http";
import { llmEnabled } from "@/lib/radar/match/llm";
import { RESEARCH_DAILY, isStuck, newJob, readResearch, runResearch, saveResearch } from "@/lib/radar/research";
import { listTargets } from "@/lib/radar/service";

/**
 * «Investigar a fondo» (cuentas con plan). POST {sector?, prompt}: arranca una investigación con búsqueda web en
 * segundo plano y devuelve el job. GET: el estado y, al terminar, las empresas con sus fuentes. No agrega nada.
 */

export const runtime = "nodejs";
export const maxDuration = 300;
export const dynamic = "force-dynamic";

export const GET = radarRoute(async ({ uid }) => json({ job: await readResearch(uid) }));

export const POST = radarRoute(async ({ req, uid, email }) => {
  if (!(await usesPlanModel(email))) return json({ error: "La investigación a fondo está incluida en los planes de Maru. Mientras tanto, usá «Buscar empresas» y «Buscar más».", code: "PLAN_REQUIRED", upgradeUrl: "/precios" }, 402);
  if (!llmEnabled()) return json({ error: "La búsqueda con IA no está disponible en este momento.", code: "NO_AI" }, 503);
  const body = await readJson(req);
  const prompt = typeof body.prompt === "string" ? body.prompt.replace(/\s+/g, " ").trim().slice(0, 600) : "";
  const sector = typeof body.sector === "string" && body.sector.trim() && body.sector !== "Todas" ? body.sector.trim().slice(0, 40) : null;
  if (prompt.length < 8) return json({ error: "Contá con más detalle qué empresas buscás (por ejemplo, el sector y el país).", code: "BAD_REQUEST" }, 400);
  const prev = await readResearch(uid);
  if (prev?.status === "running" && !isStuck(prev)) return json({ error: "Ya hay una investigación en curso. Esperá a que termine.", code: "RUNNING", job: prev }, 409);
  const wait = await takeCounter(`maru:radar:v1:u:${uid}:investigar`, RESEARCH_DAILY, 86_400_000);
  if (wait) return json({ error: `Llegaste a las ${RESEARCH_DAILY} investigaciones de hoy. Probá mañana.`, code: "LIMIT" }, 429);

  const { items } = await listTargets(uid);
  const inSector = sector ? items.filter((v) => [...v.company.industries, ...v.target.tags].some((t) => fold(t) === fold(sector))) : items;
  const input = { sector, prompt, examples: inSector.map((v) => v.company.name), exclude: items.flatMap((v) => [v.company.name, ...(v.company.canonicalDomain ? [v.company.canonicalDomain] : [])]) };
  const job = newJob(input);
  await saveResearch(uid, job);
  // Tarda de 1 a 3 minutos: sigue después de responder y la pantalla consulta el avance con GET.
  after(() => runResearch(uid, job, input));
  return json({ job }, 202);
});
