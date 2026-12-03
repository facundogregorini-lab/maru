import { UserFacingError, errorResponse } from "@/lib/claude";
import { PreseleccionRequestSchema, preseleccionar } from "@/lib/contactos2";
import { extensionOutdated } from "@/lib/extensionVersion";

/**
 * Paso 2 de «Contactos de la vacante» v2: sin IA ni cupo. Con las tarjetas de las búsquedas, descarta a quien no
 * trabaja hoy en la empresa y a RR. HH. que no recluta, y dice qué perfiles conviene que la extensión abra.
 */
export async function POST(req: Request) {
  try {
    if (extensionOutdated(req.headers.get("X-Maru-Version"))) {
      throw new UserFacingError("Actualizá la extensión de Maru para buscar contactos.", "EXTENSION_OUTDATED", 426);
    }
    const parsed = PreseleccionRequestSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new UserFacingError("No pudimos leer los resultados de LinkedIn. Probá de nuevo.", "BAD_REQUEST");
    return Response.json(preseleccionar(parsed.data.vacante, parsed.data.tarjetas));
  } catch (err) {
    return errorResponse(err);
  }
}
