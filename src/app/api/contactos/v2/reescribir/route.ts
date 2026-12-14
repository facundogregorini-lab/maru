import { extensionLoginRequired, withAccountModel } from "@/lib/billing/http";
import { UserFacingError, askStructured, errorResponse } from "@/lib/claude";
import { ReescribirRequestSchema, ReescribirSchema, escribir, reescribirBlocks } from "@/lib/contactos2";
import { CONTACTOS_PROMPT_VERSION, CONTACTOS_V2_REESCRIBIR_SYSTEM } from "@/lib/contactos-prompts";
import { extensionOutdated } from "@/lib/extensionVersion";

export const maxDuration = 60;

/**
 * Selector de idioma de una ficha: vuelve a escribir el pitch de la nota y el cuerpo del mensaje de una persona en el
 * idioma elegido. Las partes fijas (saludo, «ya apliqué», cierre) se arman en código. No cuenta un uso del cupo: no
 * busca en LinkedIn.
 */
export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  const login = extensionLoginRequired(req);
  if (login) return login;
  try {
    if (extensionOutdated(req.headers.get("X-Maru-Version"))) {
      throw new UserFacingError("Actualizá la extensión de Maru para buscar contactos.", "EXTENSION_OUTDATED", 426);
    }
    const parsed = ReescribirRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new UserFacingError("No pudimos leer el contacto. Probá de nuevo.", "BAD_REQUEST");
    const body = parsed.data;
    const out = await askStructured({
      system: CONTACTOS_V2_REESCRIBIR_SYSTEM,
      content: reescribirBlocks(body),
      schema: ReescribirSchema,
      effort: "low",
      maxTokens: 1500,
      editorialPaths: ["pitch", "cuerpo"],
    });
    const variante = body.idioma === "es" ? body.variante ?? "tu" : undefined;
    return Response.json({ ...escribir(body.contacto.nombre, body.vacante.puesto, out.pitch, out.cuerpo, { idioma: body.idioma, ...(variante ? { variante } : {}) }, body.contacto.rol), promptVersion: CONTACTOS_PROMPT_VERSION });
  } catch (err) {
    return errorResponse(err);
  }
}
