import { z } from "zod";
import { atsReport } from "../ats";
import type { CvDoc, Generation } from "../schemas";
import type { ControlHechos, RedaccionIA } from "./redaccion";

/**
 * Revisores y ciclos con tope del CV V2 (docs/CV-V2.md, etapa 5). Tres miradas separadas, ciegas a los
 * puntajes anteriores; el código decide si una revisión se acepta y cuándo parar.
 */

export const REVISORES = ["ats", "recruiter", "hiring_manager"] as const;
export type Revisor = (typeof REVISORES)[number];

/** Los criterios de cada revisor, con lo que se le pide mirar. Se puntúa la comunicación, no las calificaciones. */
export const RUBRICAS: Record<Revisor, { id: string; pregunta: string }[]> = {
  ats: [
    { id: "estructura", pregunta: "¿Las secciones tienen títulos estándar y un orden que un ATS lee sin ambigüedad?" },
    { id: "fechas", pregunta: "¿Cada experiencia tiene cargo, empresa y fechas en un formato que se puede leer?" },
    { id: "terminologia", pregunta: "¿Usa los términos de la vacante donde la experiencia los sostiene, sin listas de palabras sueltas?" },
    { id: "extraible", pregunta: "¿El texto se entiende sin el diseño (sin tablas, columnas ni símbolos raros)?" },
  ],
  recruiter: [
    { id: "obligatorios_visibles", pregunta: "¿Se ve en 10 segundos cómo cubre los requisitos obligatorios que sí cumple?" },
    { id: "progresion", pregunta: "¿Se entiende la progresión de carrera y el nivel alcanzado?" },
    { id: "escala", pregunta: "¿Se ve la escala del negocio y del equipo a cargo, donde la hay?" },
    { id: "credibilidad", pregunta: "¿Las afirmaciones suenan creíbles y específicas, sin frases genéricas?" },
  ],
  hiring_manager: [
    { id: "capacidades", pregunta: "¿Muestra con hechos las capacidades que el puesto necesita para hacer el trabajo?" },
    { id: "resultados", pregunta: "¿Los logros tienen resultados medibles o un impacto concreto?" },
    { id: "liderazgo", pregunta: "¿Se ve cómo lidera, decide y trabaja con otras áreas, si el puesto lo pide?" },
    { id: "estrategia", pregunta: "¿Se ve pensamiento estratégico (qué decidió y por qué), no sólo tareas?" },
  ],
};

export const RevisionIASchema = z.object({
  criterios: z.array(z.object({ id: z.string(), puntaje: z.number().describe("0 a 5"), comentario: z.string().describe("Una frase en español") })).describe("Uno por criterio, en el mismo orden"),
  fortalezas: z.array(z.string()).describe("1-3, en español"),
  debilidades: z.array(z.string()).describe("1-4, en español"),
  omisiones: z.array(z.string()).describe("Evidencia del perfil que haría falta mostrar y no está en el CV; en español; vacío si no hay"),
  sin_respaldo: z.array(z.object({ texto: z.string(), motivo: z.string() })).describe("Frases del CV que la evidencia no sostiene; vacío si no hay"),
  mejoras: z
    .array(
      z.object({
        donde: z.string().describe("resumen, logros_clave, habilidades, titular o experiencias.<índice>"),
        instruccion: z.string().describe("Qué cambiar, en español, concreto"),
        evidencias: z.array(z.string()).describe("Ids de evidencia que la sostienen; vacío si es sólo de forma"),
      }),
    )
    .describe("0-4 mejoras accionables, sólo con evidencia existente. Nada de sumar palabras clave sin respaldo"),
});
export type RevisionIA = z.infer<typeof RevisionIASchema>;

export type Revision = RevisionIA & { revisor: Revisor; puntaje: number };

export type Calidad = {
  /** B. Calidad de comunicación, 0-100: cómo comunica el CV la evidencia. No mide las calificaciones de la persona. */
  puntaje: number;
  estructura: number;
  porRevisor: Record<Revisor, number>;
  explicacion: string;
};

/** Puntaje de un revisor: promedio de sus criterios (0-5) llevado a 0-100. Criterios desconocidos no cuentan. */
export function puntajeRevisor(revisor: Revisor, r: RevisionIA): number {
  const ids = new Set(RUBRICAS[revisor].map((c) => c.id));
  const xs = r.criterios.filter((c) => ids.has(c.id)).map((c) => Math.min(5, Math.max(0, Number.isFinite(c.puntaje) ? c.puntaje : 0)));
  if (!xs.length) return 0;
  return Math.round((xs.reduce((a, b) => a + b, 0) / xs.length / 5) * 100);
}

/** Chequeos de estructura por código (los de `ats.ts`, sin las palabras clave) y el largo según la estrategia. */
export function estructura(doc: CvDoc, paginas: number): { puntaje: number; fallas: string[] } {
  const checks = atsReport(doc, []).checks.filter((c) => !/Largo razonable/.test(c.label));
  // ~3.500 caracteres por página A4 con la tipografía de los templates.
  const largo = doc.experiencia.reduce((s, e) => s + e.bullets.reduce((t, b) => t + b.text.length, 0), 0) + doc.resumen.length;
  checks.push({ ok: largo <= Math.max(1, Math.min(3, paginas)) * 3500, label: `Largo acorde al nivel (${paginas === 1 ? "1 página" : `${paginas} páginas`})` });
  const ok = checks.filter((c) => c.ok).length;
  return { puntaje: Math.round((ok / checks.length) * 100), fallas: checks.filter((c) => !c.ok).map((c) => c.label) };
}

export function calidad(revisiones: Revision[], est: { puntaje: number }): Calidad {
  const porRevisor = Object.fromEntries(REVISORES.map((r) => [r, revisiones.find((x) => x.revisor === r)?.puntaje ?? 0])) as Record<Revisor, number>;
  const media = REVISORES.reduce((s, r) => s + porRevisor[r], 0) / REVISORES.length;
  const puntaje = Math.round(est.puntaje * 0.25 + media * 0.75);
  return {
    puntaje,
    estructura: est.puntaje,
    porRevisor,
    explicacion: `Estructura ${est.puntaje} (25%) y el promedio de tres revisores (75%): ATS ${porRevisor.ats}, recruiter ${porRevisor.recruiter} y hiring manager ${porRevisor.hiring_manager}. Mide cómo comunica el CV tu experiencia, no la nota de un ATS real.`,
  };
}

/**
 * Se acepta una revisión si mejora la calidad más que el ruido (2 puntos), ningún revisor baja más de 5
 * y el control de hechos no tuvo que sacar más que antes. Así, mejorar una mirada no borra lo que otra valoraba.
 */
export function aceptarRevision(antes: { calidad: Calidad; control: ControlHechos }, despues: { calidad: Calidad; control: ControlHechos }): { ok: boolean; motivo: string } {
  if (despues.calidad.puntaje < antes.calidad.puntaje + 2) return { ok: false, motivo: "sin_mejora" };
  for (const r of REVISORES) if (despues.calidad.porRevisor[r] < antes.calidad.porRevisor[r] - 5) return { ok: false, motivo: `baja_${r}` };
  if (despues.control.quitados.length > antes.control.quitados.length + 1) return { ok: false, motivo: "mas_sin_respaldo" };
  return { ok: true, motivo: "mejora" };
}

/** Las mejoras de los tres revisores, sin repetir, para el ciclo de revisión. */
export function mejorasPendientes(revisiones: Revision[]): RevisionIA["mejoras"] {
  const vistas = new Set<string>();
  const out: RevisionIA["mejoras"] = [];
  for (const r of revisiones) {
    for (const m of r.mejoras) {
      const k = `${m.donde}|${m.instruccion.toLowerCase().slice(0, 60)}`;
      if (!m.instruccion.trim() || vistas.has(k)) continue;
      vistas.add(k);
      out.push(m);
    }
    for (const s of r.sin_respaldo) {
      const k = `sin_respaldo|${s.texto.toLowerCase().slice(0, 60)}`;
      if (vistas.has(k)) continue;
      vistas.add(k);
      out.push({ donde: "cv", instruccion: `Sacá o corregí «${s.texto}»: ${s.motivo}`, evidencias: [] });
    }
  }
  return out.slice(0, 10);
}

/** El CV ya controlado, otra vez con sus citas, para pedir una revisión sin perder qué respalda cada frase. */
export function comoRedaccion(gen: Generation, control: ControlHechos, estrategia: RedaccionIA["estrategia"]): RedaccionIA {
  const c = (path: string) => control.citas[path] ?? [];
  return {
    estrategia,
    titular: gen.titular,
    resumen: { texto: gen.resumen, evidencias: c("resumen") },
    logros_clave: gen.logros_clave.map((texto, i) => ({ texto, evidencias: c(`logros_clave.${i}`) })),
    habilidades: gen.habilidades.map((texto, i) => ({ texto, evidencias: c(`habilidades.${i}`) })),
    experiencias: gen.experiencias.map((e) => ({ indice: e.indice, incluir: e.incluir, logros: e.logros.map((texto, j) => ({ texto, evidencias: c(`experiencias.${e.indice}.${j}`) })) })),
    cambios_clave: gen.cambios_clave,
    recomendaciones_formulario: gen.recomendaciones_formulario,
  };
}
