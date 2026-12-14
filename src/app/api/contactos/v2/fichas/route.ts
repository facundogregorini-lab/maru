import { extensionLoginRequired, withAccountModel } from "@/lib/billing/http";
import { UserFacingError, askStructured, errorResponse } from "@/lib/claude";
import { FICHAS_EDITORIAL_PATHS, FichasRequestSchema, FichasSchema, fichasBlocks, finalizeFichas } from "@/lib/contactos2";
import { CONTACTOS_PROMPT_VERSION, CONTACTOS_V2_FICHAS_SYSTEM } from "@/lib/contactos-prompts";
import { compareVersions, extensionOutdated } from "@/lib/extensionVersion";
import { streamJson } from "@/lib/streamJson";

// Hasta 18 fichas con nota y mensaje: con el modelo de las cuentas con plan puede pasar del minuto.
export const maxDuration = 300;

/**
 * Paso 3 de «Contactos de la vacante» v2: con las tarjetas, los perfiles y los posts que la extensión leyó en LinkedIn,
 * arma el contexto de la búsqueda y una ficha por persona (rol, confianza, señales, trayectoria, vínculo con el CV,
 * nota y mensaje). La persona revisa y envía cada invitación. El cupo se cuenta en el paso 1.
 */
export const POST = (req: Request) =>
  extensionLoginRequired(req) ??
  withAccountModel(req, async () =>
    // 0.8.2: la extensión pide la respuesta en camino (`streamJson`) porque Chrome corta los pedidos largos.
    req.headers.get("X-Maru-Stream") === "1" ? streamJson(() => handlePost(req)) : handlePost(req),
  );

async function handlePost(req: Request) {
  try {
    if (extensionOutdated(req.headers.get("X-Maru-Version"))) {
      throw new UserFacingError("Actualizá la extensión de Maru para buscar contactos.", "EXTENSION_OUTDATED", 426);
    }
    const parsed = FichasRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new UserFacingError("No pudimos leer los resultados de LinkedIn. Probá de nuevo.", "BAD_REQUEST");
    const body = parsed.data;
    const fichas = await askStructured({
      system: CONTACTOS_V2_FICHAS_SYSTEM,
      content: fichasBlocks(body),
      schema: FichasSchema,
      effort: "medium",
      // Por partes (0.8.2) cada pedido escribe la mitad de las fichas; desde el 08/12/2026 son hasta 8 por pedido.
      maxTokens: body.parte ? 9000 : 14000,
      // Sólo la prosa: nombres, cargos, urls, señales y contactos en común se copian de LinkedIn.
      editorialPaths: FICHAS_EDITORIAL_PATHS,
    });
    const version = req.headers.get("X-Maru-Version") || "0";
    const referidos = compareVersions(version, "0.8.1") >= 0;
    const hiringManager = compareVersions(version, "0.8.6") >= 0;
    return Response.json({ ...finalizeFichas(fichas, body, { referidos, hiringManager }), promptVersion: CONTACTOS_PROMPT_VERSION });
  } catch (err) {
    return errorResponse(err);
  }
}
