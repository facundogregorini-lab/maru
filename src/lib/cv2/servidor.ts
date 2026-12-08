import type Anthropic from "@anthropic-ai/sdk";
import { askStructured, type UsageReport } from "../claude";
import { CRUCE_SYSTEM, GENERATE_V2_SYSTEM } from "../prompts";
import type { Analysis, Generation, Profile } from "../schemas";
import { REDACCION_EDITORIAL, RedaccionIASchema, controlarHechos, type ControlHechos, type Estrategia } from "./redaccion";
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

/** Lo que el cruce le dice a la redacción: estado y evidencia de cada requisito. */
function cruceParaIA(cruce: Cruce | null): string {
  if (!cruce) return "Sin cruce (vacante leída antes de V2).";
  return cruce.requisitos.map((r) => `${r.id} (${r.tipo}, peso ${r.peso}) ${r.estado}: ${r.texto}${r.evidencias.length ? ` ← ${r.evidencias.join(", ")}` : ""}`).join("\n");
}

export type ResultadoV2 = {
  generation: Generation;
  estrategia: Estrategia;
  cruce: Cruce | null;
  control: ControlHechos;
  anios: CareerProfile["anios"];
};

/**
 * Etapas 3 y 4: cruce, estrategia y redacción citando evidencia, y control de hechos por código.
 * `extra` son los bloques que ya arma la ruta (vacante y feedback).
 */
export async function generarV2(
  analysis: Analysis,
  profile: Profile,
  answers: Record<string, string>,
  extra: Anthropic.Beta.BetaContentBlockParam[],
  opts: { fuente?: Fuente; onUsage?: (u: UsageReport) => void } = {},
): Promise<ResultadoV2> {
  const { career, cruce } = await cruzar(analysis, profile, answers, opts);
  const experiencias = profile.experiencia.map((e, indice) => ({ indice, empresa: e.empresa, cargo: e.cargo, inicio: e.inicio, fin: e.fin, ubicacion: e.ubicacion }));
  const vacante = {
    puesto: analysis.puesto,
    empresa: analysis.empresa,
    idioma: analysis.idioma_vacante,
    nivel_esperado: analysis.nivel_esperado,
    prioridades: analysis.prioridades,
    requisitos: (analysis.requisitos ?? []).map((r) => ({ id: r.id, texto: r.texto, tipo: r.tipo, peso: r.peso, terminos: r.terminos })),
    elegibilidad: analysis.elegibilidad,
    campos_formulario: analysis.campos_formulario,
  };
  const borrador = await askStructured({
    system: GENERATE_V2_SYSTEM,
    content: [
      ...extra,
      {
        type: "text",
        text: [
          `<vacante_leida>\n${JSON.stringify(vacante, null, 2)}\n</vacante_leida>`,
          `<cruce>\n${cruceParaIA(cruce)}\n</cruce>`,
          `<experiencias>\n${JSON.stringify(experiencias)}\n</experiencias>`,
          `<evidencia>\n${evidenciaParaIA(career)}\n</evidencia>`,
        ].join("\n\n"),
      },
    ],
    schema: RedaccionIASchema,
    effort: "medium",
    nivel: "redaccion",
    maxTokens: 20000,
    editorialPaths: REDACCION_EDITORIAL,
    onUsage: opts.onUsage,
  });
  const terminosVacante = [...analysis.palabras_clave_ats, ...(analysis.requisitos ?? []).flatMap((r) => r.terminos)];
  const { generation, control } = controlarHechos(borrador, profile, career, { cruce, terminosVacante });
  return { generation, estrategia: borrador.estrategia, cruce, control, anios: career.anios };
}
