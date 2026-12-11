import { planGuard, withAccountModel } from "@/lib/billing/http";
import { askStructured, cvBlocks, errorResponse, feedbackBlock, jobBlock } from "@/lib/claude";
import { normalizeCvSource } from "@/lib/cvSource";
import { ANALYZE_SYSTEM, VACANTE_SYSTEM } from "@/lib/prompts";
import { normalizarAnalisis } from "@/lib/cv2/vacante";
import { AnalysisSchema, VacanteIASchema, type CvSource, type JobInput } from "@/lib/schemas";

export const maxDuration = 300;

type Body = JobInput & { feedback?: string; source?: CvSource };

export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  const auth = await planGuard(req);
  if (auth) return auth;
  try {
    const body = (await req.json()) as Body;
    const job = await jobBlock(body);
    const content = [feedbackBlock(body.feedback), ...(await cvBlocks(normalizeCvSource(body))), job];
    // Dos llamadas en paralelo: un solo schema con todo supera el tope de gramática de la API.
    // La lectura de la vacante no necesita el CV.
    const [analisis, vacante] = await Promise.all([
      askStructured({
        editorialPaths: ["resumen_vacante", "fortalezas_detectadas.*", "brechas.*", "preguntas.*.pregunta", "preguntas.*.por_que", "razon_template"],
        system: ANALYZE_SYSTEM, content, schema: AnalysisSchema, effort: "medium", maxTokens: 16000 }),
      askStructured({ system: VACANTE_SYSTEM, content: [job], schema: VacanteIASchema, effort: "medium", maxTokens: 12000 }),
    ]);
    return Response.json({ analysis: normalizarAnalisis({ ...analisis, ...vacante }) });
  } catch (err) {
    return errorResponse(err);
  }
}
