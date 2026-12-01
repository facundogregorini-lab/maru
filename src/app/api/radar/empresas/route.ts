import { companyIdFrom, json, radarRoute, readJson } from "@/lib/radar/http";
import type { MatchState } from "@/lib/match/clientStore";
import { RadarError, completeCompany, follow, listTargets, relevantCounts, reviewNow, unfollow, updateTarget, type CreateCompanyInput, type TargetPatch } from "@/lib/radar/service";
import { readDocs } from "@/lib/sync/server";
import type { Priority } from "@/lib/radar/types";

/**
 * Mis empresas. GET: la lista con resumen. POST {companyId | create, priority}: seguir.
 * PATCH {companyId, priority?, notes?, status?, sponsorship?}: editar. DELETE {companyId}: dejar de seguir.
 */

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

/** Con el CV de Match suma, por empresa, cuántas vacantes pasan el primer corte (`relevant`). */
export const GET = radarRoute(async ({ uid, email }) => {
  const state = ((await readDocs(email)).match?.data ?? null) as MatchState | null;
  const [list, relevant] = await Promise.all([listTargets(uid), relevantCounts(uid, { profile: state?.profile ?? null, prefs: state?.prefs ?? null }).catch(() => null)]);
  return json({ ...list, relevant });
});

const priorityOf = (x: unknown): Priority | null | undefined => (x === undefined ? undefined : x === null || x === "" ? null : (x as Priority));

export const POST = radarRoute(async ({ req, uid }) => {
  const body = await readJson(req);
  const priority = priorityOf(body.priority);
  const tags = Array.isArray(body.tags) ? body.tags.filter((x): x is string => typeof x === "string").slice(0, 5) : undefined;
  if (body.companyId !== undefined) return json(await follow(uid, { companyId: companyIdFrom(body), priority, tags }), 201);
  const c = body.create as Record<string, unknown> | undefined;
  if (!c || typeof c !== "object") throw new RadarError("Falta la empresa.", "BAD_REQUEST");
  const create: CreateCompanyInput = {
    name: String(c.name ?? ""),
    domain: typeof c.domain === "string" ? c.domain : undefined,
    careersUrl: typeof c.careersUrl === "string" ? c.careersUrl : undefined,
    industry: typeof c.industry === "string" ? c.industry : undefined,
  };
  const view = await follow(uid, { create, priority, tags });
  // Sin link de Careers: completar la ficha (IA + verificación) y leer lo que encuentre.
  if (body.verify === true && !view.sources.length) {
    try {
      await completeCompany(uid, view.company.id);
      return json((await listTargets(uid)).items.find((v) => v.company.id === view.company.id) ?? view, 201);
    } catch {
      // sin IA, cooldown o nada encontrado: queda como estaba
    }
  }
  // verify: resolver y leer la fuente apenas se agrega (lo pide la pantalla). Si falla, la empresa queda igual.
  if (body.verify === true && view.sources.length) {
    try {
      await reviewNow(uid, view.company.id);
      return json((await listTargets(uid)).items.find((v) => v.company.id === view.company.id) ?? view, 201);
    } catch {
      // cooldown o fuente caída: queda pendiente y se puede reintentar desde la ficha
    }
  }
  return json(view, 201);
});

export const PATCH = radarRoute(async ({ req, uid }) => {
  const body = await readJson(req);
  const patch: TargetPatch = {};
  if ("priority" in body) patch.priority = priorityOf(body.priority) ?? null;
  if ("notes" in body) patch.notes = body.notes as string;
  if ("status" in body) patch.status = body.status as TargetPatch["status"];
  if ("sponsorship" in body) patch.sponsorship = (body.sponsorship ?? null) as TargetPatch["sponsorship"];
  return json({ target: await updateTarget(uid, companyIdFrom(body), patch) });
});

export const DELETE = radarRoute(async ({ req, uid }) => {
  const body = await readJson(req);
  const ok = await unfollow(uid, companyIdFrom(body));
  return ok ? json({ ok }) : json({ error: "No seguís esa empresa.", code: "NOT_FOUND" }, 404);
});
