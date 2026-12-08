import { planGuard, withAccountModel } from "@/lib/billing/http";
import { askStructured, cvBlocks, errorResponse, feedbackBlock, jobBlock } from "@/lib/claude";
import { normalizeCvSource } from "@/lib/cvSource";
import { ANALYZE_SYSTEM } from "@/lib/prompts";
import { normalizarAnalisis } from "@/lib/cv2/vacante";
import { AnalysisIASchema, type CvSource, type JobInput } from "@/lib/schemas";

export const maxDuration = 300;

type Body = JobInput & { feedback?: string; source?: CvSource };

export const POST = (req: Request) => withAccountModel(req, () => handlePost(req));

async function handlePost(req: Request) {
  const auth = await planGuard(req);
  if (auth) return auth;
  try {
    const body = (await req.json()) as Body;
    const content = [feedbackBlock(body.feedback), ...(await cvBlocks(normalizeCvSource(body))), await jobBlock(body)];
    const leida = await askStructured({
      editorialPaths: ["resumen_vacante", "fortalezas_detectadas.*", "brechas.*", "preguntas.*.pregunta", "preguntas.*.por_que", "razon_template"],
      system: ANALYZE_SYSTEM, content, schema: AnalysisIASchema, effort: "medium", maxTokens: 20000 });
    return Response.json({ analysis: normalizarAnalisis(leida) });
  } catch (err) {
    return errorResponse(err);
  }
}
