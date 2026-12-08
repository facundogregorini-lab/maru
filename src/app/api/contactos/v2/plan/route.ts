import { extensionGuard, withAccountModel } from "@/lib/billing/http";
import { UserFacingError, askStructured, errorResponse } from "@/lib/claude";
import { PlanV2RequestSchema, VacanteIASchema, buildSearchesV2, normalizarVacante, planV2Blocks } from "@/lib/contactos2";
import { CONTACTOS_PROMPT_VERSION, CONTACTOS_V2_PLAN_SYSTEM } from "@/lib/contactos-prompts";
import { compareVersions, extensionOutdated } from "@/lib/extensionVersion";

export const maxDuration = 60;

/**
 * Paso 1 de «Contactos de la vacante» v2 (extensión 0.6.0): lee la vacante completa (nivel, equipo, sedes, partners,
 * fecha y, desde el 08/12/2026, unidad de negocio, ciudad, a quién reporta, palabras del área y requisitos que dejan
 * afuera a candidatos) y devuelve las búsquedas que hace la extensión en el LinkedIn de la persona. Acá no se consulta LinkedIn.
 * Cuenta un uso del cupo de contactos; los pasos siguientes no.
 */
export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  try {
    if (extensionOutdated(req.headers.get("X-Maru-Version"))) {
      throw new UserFacingError("Actualizá la extensión de Maru para buscar contactos.", "EXTENSION_OUTDATED", 426);
    }
    const parsed = PlanV2RequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new UserFacingError("No pudimos leer la vacante. Recargá la página y probá de nuevo.", "BAD_REQUEST");
    const body = parsed.data;
    if (body.page.text.trim().length < 200) {
      throw new UserFacingError("No encontramos la vacante en esta pestaña. Abrí el aviso completo y probá de nuevo.", "JOB_MISSING", 422);
    }
    const quota = await extensionGuard(req, "contactos");
    if (quota.blocked) return quota.blocked;
    // Datos copiados de la página: sin revisión editorial.
    const leida = await askStructured({ system: CONTACTOS_V2_PLAN_SYSTEM, content: planV2Blocks(body), schema: VacanteIASchema, effort: "low", maxTokens: 3000, verbatim: true });
    // Unidad, a quién reporta y requisitos (2026-12-08); los requisitos también se leen sin IA.
    const vacante = normalizarVacante(leida, body.page.text);
    // La búsqueda de quien sería el hiring manager, desde la 0.8.6.
    const hiringManager = compareVersions(req.headers.get("X-Maru-Version") || "0", "0.8.6") >= 0;
    const { busquedas, posts } = buildSearchesV2(vacante, { hiringManager });
    if (!busquedas.length) {
      throw new UserFacingError("No pudimos saber qué empresa publica esta vacante. Abrí el aviso en el sitio de la empresa o en LinkedIn y probá de nuevo.", "COMPANY_MISSING", 422);
    }
    return Response.json({
      vacante,
      busquedas,
      posts,
      promptVersion: CONTACTOS_PROMPT_VERSION,
      ...(quota.remaining !== null ? { remaining: quota.remaining, limit: quota.limit } : {}),
    });
  } catch (err) {
    return errorResponse(err);
  }
}
