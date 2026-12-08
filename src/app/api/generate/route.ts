import { planGuard, withAccountModel } from "@/lib/billing/http";
import { askStructured, errorResponse, feedbackBlock, jobBlock } from "@/lib/claude";
import { generarV2 } from "@/lib/cv2/servidor";
import { GENERATE_SYSTEM } from "@/lib/prompts";
import { GenerationSchema, type Analysis, type JobInput, type Profile } from "@/lib/schemas";

export const maxDuration = 300;

type Body = JobInput & {
  feedback?: string;
  profile: Profile;
  analysis: Analysis;
  answers: Record<string, string>;
};

export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  const auth = await planGuard(req);
  if (auth) return auth;
  try {
    const body = (await req.json()) as Body;
    const indexed = body.profile.experiencia.map((e, indice) => ({ indice, ...e }));
    const qa = body.analysis.preguntas
      .map((q) => `- ${q.pregunta}\n  Respuesta: ${body.answers[q.id]?.trim() || "(sin responder)"}`)
      .join("\n");
    const content = [
      await jobBlock(body),
      feedbackBlock(body.feedback),
      {
        type: "text" as const,
        text: [
          `<perfil>\n${JSON.stringify({ ...body.profile, experiencia: indexed }, null, 2)}\n</perfil>`,
          `<analisis_previo>\n${JSON.stringify(body.analysis, null, 2)}\n</analisis_previo>`,
          `<respuestas_a_preguntas>\n${qa}\n</respuestas_a_preguntas>`,
        ].join("\n\n"),
      },
    ];
    const limit = await planGuard(req, "cv");
    if (limit) return limit;
    // CV V2 (docs/CV-V2.md): con la vacante leída por requisitos, cruce + redacción citando evidencia + control de hechos.
    if (body.analysis.requisitos?.length) {
      const v2 = await generarV2(body.analysis, body.profile, body.answers ?? {}, content.slice(0, 2));
      // Sólo cantidades: nunca contenido de la persona en los logs.
      const motivos: Record<string, number> = {};
      for (const q of v2.control.quitados) motivos[q.motivo] = (motivos[q.motivo] ?? 0) + 1;
      console.info(`MARU_CV_CONTROL ${JSON.stringify({ quitados: motivos, repuestos: v2.control.repuestos.length, encaje: v2.cruce?.encaje.puntaje ?? null, riesgo: v2.cruce?.riesgo.nivel ?? null, calidad: v2.calidad?.puntaje ?? null, ciclos: v2.ciclos.map((c) => `${c.antes}>${c.despues}:${c.motivo}`) })}`);
      return Response.json({ generation: v2.generation, v2: { estrategia: v2.estrategia, cruce: v2.cruce, control: v2.control, anios: v2.anios, calidad: v2.calidad, revisiones: v2.revisiones, ciclos: v2.ciclos } });
    }
    const generation = await askStructured({
      editorialPaths: ["titular", "resumen", "logros_clave.*", "experiencias.*.logros.*", "cambios_clave.*", "recomendaciones_formulario.*.respuesta_sugerida", "recomendaciones_formulario.*.por_que", "recomendaciones_formulario.*.tip"],
      system: GENERATE_SYSTEM, content, schema: GenerationSchema, effort: "medium", nivel: "redaccion" });
    return Response.json({ generation });
  } catch (err) {
    return errorResponse(err);
  }
}
