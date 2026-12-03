import { planGuard, withAccountModel } from "@/lib/billing/http";
import { askStructured, errorResponse, UserFacingError } from "@/lib/claude";
import { measuredMatch } from "@/lib/fitProgress";
import type { HandoffMatch } from "@/lib/match/clientStore";
import { REMATCH_SYSTEM } from "@/lib/prompts";
import { RematchSchema, type Analysis, type Profile } from "@/lib/schemas";

export const maxDuration = 60;

type Body = {
  match: HandoffMatch;
  profile: Profile;
  analysis: Pick<Analysis, "puesto" | "empresa" | "resumen_vacante" | "requisitos_clave" | "brechas" | "preguntas">;
  answers: Record<string, string>;
};

const isPart = (p: unknown): p is { puntos: number; max: number } =>
  !!p && typeof p === "object" && Number.isFinite((p as { puntos: number }).puntos) && Number.isFinite((p as { max: number }).max);

/**
 * Vuelve a medir requisitos y preferencias con las respuestas de la postulación. Una llamada chica (Haiku, sin pasar a
 * Opus aunque la cuenta tenga plan): no lee el aviso de nuevo, usa el análisis que ya tiene la persona.
 */
export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  const auth = await planGuard(req);
  if (auth) return auth;
  try {
    const raw = await req.text();
    if (raw.length > 200_000) throw new UserFacingError("El pedido es demasiado grande.", "TOO_LARGE");
    const body = JSON.parse(raw) as Body;
    const m = body.match;
    if (!m || !Number.isFinite(m.score) || !m.parts || !["rol", "seniority", "requisitos", "preferencias"].every((k) => isPart(m.parts[k as keyof HandoffMatch["parts"]])))
      throw new UserFacingError("Falta el match de la búsqueda.", "BAD_REQUEST");
    if (!body.profile || !body.analysis?.preguntas) throw new UserFacingError("Falta la postulación.", "BAD_REQUEST");
    const qa = body.analysis.preguntas
      .map((q) => `- ${q.pregunta}\n  Respuesta: ${String(body.answers?.[q.id] ?? "").trim().slice(0, 1500) || "(sin responder)"}`)
      .join("\n");
    const vacante = {
      puesto: body.analysis.puesto,
      empresa: body.analysis.empresa,
      resumen: body.analysis.resumen_vacante,
      requisitos: body.analysis.requisitos_clave,
      brechas: body.analysis.brechas,
    };
    const perfil = { titulo: body.profile.titulo, ubicacion: body.profile.ubicacion, resumen: body.profile.resumen, aptitudes: body.profile.aptitudes, experiencia: body.profile.experiencia };
    const nuevo = await askStructured({
      system: REMATCH_SYSTEM,
      content: [
        {
          type: "text",
          text: [
            `<vacante>\n${JSON.stringify(vacante, null, 2)}\n</vacante>`,
            `<perfil>\n${JSON.stringify(perfil)}\n</perfil>`,
            `<puntaje_original>\nrequisitos: ${m.parts.requisitos.puntos}/${m.parts.requisitos.max}\npreferencias: ${m.parts.preferencias.puntos}/${m.parts.preferencias.max}\n</puntaje_original>`,
            `<respuestas>\n${qa}\n</respuestas>`,
          ].join("\n\n"),
        },
      ],
      schema: RematchSchema,
      effort: "low",
      nivel: "rapido",
      ignorePlan: true,
      maxTokens: 2000,
      timeoutMs: 45_000,
      editorialPaths: ["resumen"],
    });
    return Response.json({ match: measuredMatch(m, nuevo), resumen: nuevo.resumen });
  } catch (err) {
    return errorResponse(err);
  }
}
