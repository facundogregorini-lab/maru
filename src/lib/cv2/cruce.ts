import { z } from "zod";
import type { Analysis, Elegibilidad, RequisitoVacante } from "../schemas";
import { aniosDeExperiencias, type CareerProfile } from "./evidencia";

/**
 * Cruce requisito ↔ evidencia del CV V2 (docs/CV-V2.md, etapa 3). La IA propone un estado y los ids que lo
 * respaldan; el código descarta ids que no existen, baja lo que no tiene respaldo y calcula los puntajes.
 */

export const ESTADOS_REQUISITO = ["cumple", "parcial", "no_demostrado", "desconocido"] as const;
export type EstadoRequisito = (typeof ESTADOS_REQUISITO)[number];

export const CruceIASchema = z.object({
  requisitos: z
    .array(
      z.object({
        id: z.string().describe("El id del requisito (R1, R2…), tal cual"),
        estado: z.enum(ESTADOS_REQUISITO),
        evidencias: z.array(z.string()).describe("Ids de evidencia que lo respaldan (E1.2, A3…), sólo de la lista; vacío si no hay"),
        transferible: z.boolean().describe("true si la evidencia es de un contexto parecido, no el mismo (otra industria, otro canal)"),
        reciente: z.boolean().describe("true si la evidencia es de los últimos 5 años"),
        confianza: z.enum(["alta", "media", "baja"]),
        explicacion: z.string().describe("Una frase en español: por qué ese estado, citando la experiencia (empresa y qué hizo)"),
        pregunta: z.string().describe("Si es parcial o desconocido: una pregunta corta que la persona pueda responder para documentarlo; '' si no hace falta"),
      }),
    )
    .describe("Uno por requisito, en el mismo orden"),
  elegibilidad: z
    .array(
      z.object({
        indice: z.number().describe("Índice (desde 0) en la lista de elegibilidad"),
        estado: z.enum(["cumple", "no_cumple", "desconocido"]),
        explicacion: z.string().describe("Una frase en español"),
      }),
    )
    .describe("Uno por condición de elegibilidad; vacío si no hay"),
  contradicciones: z
    .array(z.object({ evidencias: z.array(z.string()), detalle: z.string().describe("Una frase en español: qué no cierra") }))
    .describe("Datos del perfil que se contradicen entre sí (fechas, cargos, cifras); vacío si no hay"),
});
export type CruceIA = z.infer<typeof CruceIASchema>;

export type CruceRequisito = {
  id: string;
  texto: string;
  tipo: RequisitoVacante["tipo"];
  peso: number;
  estado: EstadoRequisito;
  evidencias: string[];
  transferible: boolean;
  reciente: boolean;
  confianza: "alta" | "media" | "baja";
  explicacion: string;
  pregunta: string;
};

export type CruceElegibilidad = Elegibilidad & { estado: "cumple" | "no_cumple" | "desconocido"; explicacion: string };

export type Riesgo = "bajo" | "medio" | "alto";

export type Cruce = {
  requisitos: CruceRequisito[];
  elegibilidad: CruceElegibilidad[];
  contradicciones: { evidencias: string[]; detalle: string }[];
  /** A. Encaje documentado: Σ peso × (cumple 1, parcial 0,5). No es una probabilidad de entrevista. */
  encaje: { puntaje: number; explicacion: string };
  /** Obligatorios: separados del puntaje. Un 80 de encaje no esconde un obligatorio sin cumplir. */
  obligatorios: { total: number; cumplidos: number; faltan: string[] };
  /** C. Riesgo de quedar afuera por un obligatorio o por elegibilidad. */
  riesgo: { nivel: Riesgo; motivos: string[] };
  /** Las preguntas que más pueden subir el encaje documentado, por peso. */
  preguntas: { requisito: string; pregunta: string; peso: number }[];
};

const FACTOR: Record<EstadoRequisito, number> = { cumple: 1, parcial: 0.5, no_demostrado: 0, desconocido: 0 };

/** «8+ años», «5 years of», «más de 10 años»: el mínimo de años que pide un requisito, o null. */
export function aniosPedidos(texto: string): number | null {
  const m = texto.match(/\b(?:at least |minimum (?:of )?|más de |mas de |mínimo |minimo |al menos )?(\d{1,2})\s?\+?\s?(?:years|yrs|años|anos)\b/i);
  return m ? Number(m[1]) : null;
}

/** «5+ years of experience», «al menos 8 años de experiencia laboral»: años de carrera, sin un área. */
export function aniosGenericos(texto: string): boolean {
  return /^\s*(?:at least |minimum (?:of )?|más de |mas de |mínimo |minimo |al menos )?\d{1,2}\s?\+?\s?(?:years|yrs|años|anos)(?: of| de)?\s*(?:professional |work |relevant |total )?(?:experience|experiencia)?(?: profesional| laboral| relevante| total)?\.?\s*$/i.test(texto);
}

/** El estado que la IA propuso, corregido con lo que el código puede comprobar. */
function corregir(r: RequisitoVacante, ia: CruceIA["requisitos"][number] | undefined, career: CareerProfile): CruceRequisito {
  const existentes = new Set(career.evidencias.map((e) => e.id));
  const evidencias = [...new Set((ia?.evidencias ?? []).filter((id) => existentes.has(id)))];
  let estado: EstadoRequisito = ia?.estado ?? "desconocido";
  let confianza = ia?.confianza ?? "baja";
  let explicacion = ia?.explicacion?.trim() ?? "";
  // Sin evidencia que exista, no se puede dar por cumplido: quizás lo tiene, pero no está escrito.
  if ((estado === "cumple" || estado === "parcial") && !evidencias.length) {
    estado = "desconocido";
    confianza = "baja";
  }
  // Lo que sale sólo de un CV que armó Maru (o de una inferencia) no cuenta como cumplido.
  const porId = new Map(career.evidencias.map((e) => [e.id, e]));
  if (estado === "cumple" && evidencias.every((id) => porId.get(id)?.estado === "inferido")) {
    estado = "parcial";
    confianza = "baja";
  }
  // Los años se calculan: la IA no los puede estirar.
  const pide = aniosPedidos(r.texto);
  if (pide !== null && (estado === "cumple" || estado === "parcial")) {
    // «8+ años de experiencia» se mide con toda la carrera; «3+ años como analista», sólo con las experiencias citadas.
    const citadas = [...new Set(evidencias.map((id) => /^E(\d+)\./.exec(id)?.[1]).filter((n): n is string => !!n).map((n) => Number(n) - 1))];
    const tiene =
      r.categoria === "liderazgo" ? career.anios.liderazgo : citadas.length && !aniosGenericos(r.texto) ? aniosDeExperiencias(career, citadas) : career.anios.experiencia;
    if (tiene < pide) {
      const nuevo: EstadoRequisito = tiene >= pide * 0.75 ? "parcial" : "no_demostrado";
      if (nuevo !== estado) {
        estado = nuevo;
        explicacion = `Pide ${pide} años y ${r.categoria === "liderazgo" ? `el perfil suma ${tiene} liderando equipos` : citadas.length && !aniosGenericos(r.texto) ? `las experiencias que lo muestran suman ${tiene}` : `el perfil suma ${tiene}`}, contados por fechas.`;
      }
    }
  }
  return {
    id: r.id,
    texto: r.texto,
    tipo: r.tipo,
    peso: r.peso,
    estado,
    evidencias: estado === "no_demostrado" || estado === "desconocido" ? [] : evidencias,
    transferible: !!ia?.transferible,
    reciente: !!ia?.reciente,
    confianza,
    explicacion,
    pregunta: estado === "cumple" || estado === "no_demostrado" ? "" : (ia?.pregunta ?? "").trim(),
  };
}

/** Une la respuesta de la IA con la vacante y la evidencia, y calcula los puntajes. */
export function armarCruce(analysis: Analysis, career: CareerProfile, ia: CruceIA): Cruce {
  const reqs = analysis.requisitos ?? [];
  const porId = new Map(ia.requisitos.map((r) => [r.id.trim().toUpperCase(), r]));
  const requisitos = reqs.map((r) => corregir(r, porId.get(r.id), career));

  const elegIA = new Map(ia.elegibilidad.map((e) => [e.indice, e]));
  const elegibilidad: CruceElegibilidad[] = (analysis.elegibilidad ?? []).map((e, i) => ({
    ...e,
    estado: elegIA.get(i)?.estado ?? "desconocido",
    explicacion: elegIA.get(i)?.explicacion?.trim() ?? "",
  }));

  const existentes = new Set(career.evidencias.map((e) => e.id));
  const contradicciones = [
    ...ia.contradicciones.map((c) => ({ evidencias: c.evidencias.filter((id) => existentes.has(id)), detalle: c.detalle.trim() })).filter((c) => c.detalle),
    ...career.conflictos.filter((c) => c.tipo !== "dato_incompleto").map((c) => ({ evidencias: [`E${c.experiencia + 1}.c`], detalle: c.detalle })),
  ];

  const puntaje = Math.round(requisitos.reduce((s, r) => s + r.peso * FACTOR[r.estado], 0));
  const cumple = requisitos.filter((r) => r.estado === "cumple").length;
  const parcial = requisitos.filter((r) => r.estado === "parcial").length;
  const oblig = requisitos.filter((r) => r.tipo === "obligatorio");
  const faltan = oblig.filter((r) => r.estado !== "cumple").map((r) => r.texto);

  const motivos: string[] = [];
  let nivel: Riesgo = "bajo";
  const subir = (n: Riesgo) => {
    if (n === "alto" || (n === "medio" && nivel === "bajo")) nivel = n;
  };
  for (const e of elegibilidad.filter((x) => x.obligatorio)) {
    if (e.estado === "no_cumple") {
      subir("alto");
      motivos.push(`No cumplís: ${e.texto}`);
    } else if (e.estado === "desconocido") {
      subir("medio");
      motivos.push(`Confirmá: ${e.texto}`);
    }
  }
  for (const r of oblig) {
    if (r.estado === "no_demostrado") {
      subir("alto");
      motivos.push(`Obligatorio sin demostrar: ${r.texto}`);
    } else if (r.estado !== "cumple") {
      subir("medio");
      motivos.push(`Obligatorio ${r.estado === "parcial" ? "a medias" : "sin documentar"}: ${r.texto}`);
    }
  }

  const preguntas = requisitos
    .filter((r) => r.pregunta && (r.estado === "parcial" || r.estado === "desconocido"))
    .sort((a, b) => b.peso * (1 - FACTOR[b.estado]) - a.peso * (1 - FACTOR[a.estado]))
    .slice(0, 5)
    .map((r) => ({ requisito: r.id, pregunta: r.pregunta, peso: r.peso }));

  return {
    requisitos,
    elegibilidad,
    contradicciones,
    encaje: {
      puntaje,
      explicacion: reqs.length
        ? `${cumple} de ${reqs.length} requisitos demostrados${parcial ? ` y ${parcial} a medias` : ""}, ponderados por su peso en el puesto.`
        : "La vacante no tiene requisitos leídos para medir el encaje.",
    },
    obligatorios: { total: oblig.length, cumplidos: oblig.length - faltan.length, faltan },
    riesgo: { nivel, motivos },
    preguntas,
  };
}

/** La evidencia en el formato que lee la IA: id, empresa, período, estado y texto. */
export function evidenciaParaIA(career: CareerProfile): string {
  const lineas = career.evidencias.map((e) => `${e.id} | ${e.empresa || "—"} | ${e.periodo || "—"} | ${e.estado} | ${e.texto.replace(/\s+/g, " ").slice(0, 400)}`);
  const anios = `Años calculados por fechas (sin superposiciones): experiencia ${career.anios.experiencia}, liderando equipos ${career.anios.liderazgo}, gestionando gestores ${career.anios.gestionDeGestores}.`;
  return `${anios}\n${lineas.join("\n")}`;
}
