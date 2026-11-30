import { companyIdFrom, json, radarRoute, readJson } from "@/lib/radar/http";
import { setDisposition } from "@/lib/radar/match/engine";
import { RadarError, assertFollows, learnFromDisposition } from "@/lib/radar/service";

/**
 * Descartar (o volver a mostrar) una vacante: POST {companyId, jobId, undo?}. Con keep: true, «Esto sí me interesa»:
 * la rescata del primer corte y queda entre las relevantes. Es una preferencia personal.
 */

export const runtime = "nodejs";

export const POST = radarRoute(async ({ req, uid }) => {
  const body = await readJson(req);
  const companyId = companyIdFrom(body);
  const jobId = typeof body.jobId === "string" && /^job_[a-f0-9]{20}$/.test(body.jobId) ? body.jobId : null;
  if (!jobId) throw new RadarError("Vacante inválida.", "BAD_REQUEST");
  await assertFollows(uid, companyId);
  const disposition = body.undo === true ? null : body.keep === true ? "kept" : "dismissed";
  await setDisposition(uid, companyId, jobId, disposition);
  // El título queda marcado para el primer corte (descartar = «no», rescatar = «encaja»).
  await learnFromDisposition(uid, companyId, jobId, disposition);
  return json({ ok: true });
});
