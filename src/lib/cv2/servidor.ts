import type Anthropic from "@anthropic-ai/sdk";
import { askStructured, type UsageReport } from "../claude";
import { buildCvDoc, cvToText } from "../cv";
import { CRUCE_SYSTEM, GENERATE_V2_SYSTEM, REVISAR_SYSTEM, revisorSystem } from "../prompts";
import { contextFromAnalysis, type Analysis, type Generation, type Profile } from "../schemas";
import {
  REVISORES,
  RUBRICAS,
  RevisionIASchema,
  aceptarRevision,
  calidad as medirCalidad,
  comoRedaccion,
  estructura,
  mejorasPendientes,
  puntajeRevisor,
  type Calidad,
  type Revision,
} from "./revision";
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

export type Ciclo = { n: number; antes: number; despues: number; aceptado: boolean; motivo: string; mejoras: string[] };

export type ResultadoV2 = {
  generation: Generation;
  estrategia: Estrategia;
  cruce: Cruce | null;
  control: ControlHechos;
  anios: CareerProfile["anios"];
  /** B. Calidad de comunicación de la versión final, con las tres revisiones. null si no se pudo revisar. */
  calidad: Calidad | null;
  revisiones: Revision[];
  ciclos: Ciclo[];
  /** Texto de cada evidencia citada (cruce, estrategia y CV), para mostrar la matriz requisito ↔ evidencia. */
  evidencias: Record<string, { texto: string; empresa: string; periodo: string }>;
};

/** Lo que la pantalla recibe además del CV. */
export type InformeV2 = Omit<ResultadoV2, "generation">;

/** Ciclos de revisión: `CV_MAX_CICLOS` (0 a 3), por defecto 2 (decisión del dueño, 08/12/2026). */
export function maxCiclos(): number {
  const n = Number(process.env.CV_MAX_CICLOS ?? 2);
  return Number.isFinite(n) ? Math.min(3, Math.max(0, Math.round(n))) : 2;
}
/** Con la calidad en este nivel no vale la pena otra vuelta. */
const CALIDAD_SUFICIENTE = 90;
/** No arrancar un ciclo nuevo pasado este tiempo: la ruta tiene 300 s. */
const PRESUPUESTO_MS = 170_000;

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
  const controlar = (b: typeof borrador) => controlarHechos(b, profile, career, { cruce, terminosVacante });
  const contexto = [
    `<vacante_leida>\n${JSON.stringify(vacante, null, 2)}\n</vacante_leida>`,
    `<evidencia>\n${evidenciaParaIA(career)}\n</evidencia>`,
  ].join("\n\n");

  /** Las tres miradas en paralelo, ciegas a los puntajes anteriores. Si una falla, esa queda en 0 y no se itera. */
  const sinRevision = { revisiones: [] as Revision[], calidad: medirCalidad([], { puntaje: 0 }), completa: false };
  const revisar = async (gen: Generation): Promise<{ revisiones: Revision[]; calidad: Calidad; completa: boolean }> => {
    // Una revisión que falla nunca tira abajo el CV: queda sin revisar y no se itera.
    try {
      return await revisarCv(gen);
    } catch {
      console.warn("MARU_CV_REVISION_UNAVAILABLE");
      return sinRevision;
    }
  };
  const revisarCv = async (gen: Generation): Promise<{ revisiones: Revision[]; calidad: Calidad; completa: boolean }> => {
    const doc = buildCvDoc(profile, gen, { ...contextFromAnalysis(analysis), pais: analysis.pais_empresa ?? "" });
    const cv = cvToText(doc);
    const r = await Promise.allSettled(
      REVISORES.map((revisor) =>
        Promise.resolve().then(() => askStructured({
          system: revisorSystem(revisor, RUBRICAS[revisor]),
          content: [{ type: "text", text: `${contexto}\n\n<cv>\n${cv}\n</cv>` }],
          schema: RevisionIASchema,
          effort: "low",
          maxTokens: 4000,
          onUsage: opts.onUsage,
        })).then((x): Revision => ({ ...x, revisor, puntaje: puntajeRevisor(revisor, x) })),
      ),
    );
    const revisiones = r.flatMap((x) => (x.status === "fulfilled" ? [x.value] : []));
    return { revisiones, calidad: medirCalidad(revisiones, estructura(doc, borrador.estrategia.paginas)), completa: revisiones.length === REVISORES.length };
  };

  const inicio = Date.now();
  let actual = { borrador, ...controlar(borrador) };
  let rev = await revisar(actual.generation);
  const ciclos: Ciclo[] = [];
  for (let n = 1; n <= maxCiclos(); n++) {
    if (!rev.completa || rev.calidad.puntaje >= CALIDAD_SUFICIENTE || Date.now() - inicio > PRESUPUESTO_MS) break;
    const mejoras = mejorasPendientes(rev.revisiones);
    if (!mejoras.length) break;
    const previo = comoRedaccion(actual.generation, actual.control, borrador.estrategia);
    const revisado = await askStructured({
      system: REVISAR_SYSTEM,
      content: [
        ...extra,
        {
          type: "text",
          text: `${contexto}\n\n<borrador>\n${JSON.stringify(previo)}\n</borrador>\n\n<mejoras>\n${JSON.stringify(mejoras, null, 2)}\n</mejoras>`,
        },
      ],
      schema: RedaccionIASchema,
      effort: "medium",
      nivel: "redaccion",
      maxTokens: 20000,
      editorialPaths: REDACCION_EDITORIAL,
      onUsage: opts.onUsage,
    });
    // La estrategia es la del primer borrador: la revisión no cambia qué hay que conservar.
    const candidato = { borrador: { ...revisado, estrategia: borrador.estrategia }, ...controlar({ ...revisado, estrategia: borrador.estrategia }) };
    const nuevaRev = await revisar(candidato.generation);
    const d = nuevaRev.completa ? aceptarRevision({ calidad: rev.calidad, control: actual.control }, { calidad: nuevaRev.calidad, control: candidato.control }) : { ok: false, motivo: "revision_incompleta" };
    ciclos.push({ n, antes: rev.calidad.puntaje, despues: nuevaRev.calidad.puntaje, aceptado: d.ok, motivo: d.motivo, mejoras: mejoras.map((m) => m.instruccion) });
    if (!d.ok) break;
    actual = candidato;
    rev = nuevaRev;
  }

  const citadas = new Set([
    ...(cruce?.requisitos ?? []).flatMap((r) => r.evidencias),
    ...borrador.estrategia.argumentos.flatMap((a) => a.evidencias),
    ...Object.values(actual.control.citas).flat(),
  ]);
  const evidencias: ResultadoV2["evidencias"] = {};
  for (const e of career.evidencias) if (citadas.has(e.id)) evidencias[e.id] = { texto: e.texto.slice(0, 300), empresa: e.empresa, periodo: e.periodo };

  return {
    evidencias,
    generation: actual.generation,
    estrategia: borrador.estrategia,
    cruce,
    control: actual.control,
    anios: career.anios,
    calidad: rev.revisiones.length ? rev.calidad : null,
    revisiones: rev.revisiones,
    ciclos,
  };
}
