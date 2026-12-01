import type { MatchState } from "@/lib/match/clientStore";
import { json, radarRoute } from "@/lib/radar/http";
import { pageList } from "@/lib/radar/pageList";
import { detectedOpportunities } from "@/lib/radar/service";
import { readDocs } from "@/lib/sync/server";

/** Vacantes detectadas en las empresas que sigue la persona (sin evaluar) y, aparte, las del piloto. */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Con el CV de Match, cada vacante trae su primer corte (relevante, a verificar, descartada y por qué). */
export const GET = radarRoute(async ({ uid, email }) => {
  const state = ((await readDocs(email)).match?.data ?? null) as MatchState | null;
  const result = await detectedOpportunities(uid, { profile: state?.profile ?? null, prefs: state?.prefs ?? null });
  // La página recibe como mucho PAGE_MAX_JOBS vacantes livianas (pageList.ts); el resumen del corte cuenta todas.
  return json({ ...result, ...pageList(result.jobs) });
});
