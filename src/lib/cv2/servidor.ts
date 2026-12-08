import { askStructured, type UsageReport } from "../claude";
import { CRUCE_SYSTEM } from "../prompts";
import type { Analysis, Profile } from "../schemas";
import { CruceIASchema, armarCruce, evidenciaParaIA, type Cruce } from "./cruce";
import { construirEvidencia, type CareerProfile, type Fuente } from "./evidencia";

/**
 * Cruce requisito ↔ evidencia (etapa 3): una llamada con el modelo rápido. Sin requisitos leídos
 * (sesiones anteriores a V2) devuelve null y la generación sigue como antes.
 */
export async function cruzar(
  analysis: Analysis,
  profile: Profile,
  answers: Record<string, string>,
  opts: { fuente?: Fuente; onUsage?: (u: UsageReport) => void } = {},
): Promise<{ career: CareerProfile; cruce: Cruce | null }> {
  const respuestas = analysis.preguntas.map((q) => ({ pregunta: q.pregunta, respuesta: String(answers[q.id] ?? "").slice(0, 1500) }));
  const career = construirEvidencia(profile, { fuente: opts.fuente, respuestas });
  if (!analysis.requisitos?.length) return { career, cruce: null };
  const vacante = {
    puesto: analysis.puesto,
    empresa: analysis.empresa,
    nivel_esperado: analysis.nivel_esperado,
    requisitos: analysis.requisitos.map((r) => ({ id: r.id, texto: r.texto, tipo: r.tipo, categoria: r.categoria })),
    elegibilidad: (analysis.elegibilidad ?? []).map((e, indice) => ({ indice, tipo: e.tipo, texto: e.texto, pais: e.pais })),
  };
  const ia = await askStructured({
    system: CRUCE_SYSTEM,
    content: [
      {
        type: "text",
        text: [
          `<vacante>\n${JSON.stringify(vacante, null, 2)}\n</vacante>`,
          `<evidencia>\n${evidenciaParaIA(career)}\n</evidencia>`,
        ].join("\n\n"),
      },
    ],
    schema: CruceIASchema,
    effort: "low",
    maxTokens: 8000,
    editorialPaths: ["requisitos.*.explicacion", "requisitos.*.pregunta"],
    onUsage: opts.onUsage,
  });
  return { career, cruce: armarCruce(analysis, career, ia) };
}
