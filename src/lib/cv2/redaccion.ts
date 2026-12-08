import { z } from "zod";
import { seniorityFromTitle } from "../match/extract";
import { SENIORITY_ORDER } from "../match/types";
import type { Generation, Profile } from "../schemas";
import type { Cruce } from "./cruce";
import { aniosInflados, cifrasSinRespaldo, mesDe, type CareerProfile } from "./evidencia";

/**
 * Estrategia, redacción con citas y control de hechos del CV V2 (docs/CV-V2.md, etapa 4).
 * La IA redacta citando ids de evidencia; el código saca lo que no se puede respaldar y
 * repone la evidencia esencial que una versión más corta haya dejado afuera.
 */

const Citado = z.object({
  texto: z.string(),
  evidencias: z.array(z.string()).describe("Ids de evidencia que respaldan TODO lo que dice el texto (E1.2, P1, A3…); nunca de otra experiencia"),
});

export const RedaccionIASchema = z.object({
  estrategia: z.object({
    posicionamiento: z.string().describe("En una frase, en español: cómo conviene presentar a la persona para este puesto"),
    argumentos: z
      .array(z.object({ texto: z.string().describe("El argumento, en español, en una frase"), requisitos: z.array(z.string()), evidencias: z.array(z.string()) }))
      .describe("5-8 argumentos más fuertes de la persona para este puesto, cada uno con los requisitos (R…) que cubre y la evidencia que lo prueba"),
    conservar: z.array(z.string()).describe("Ids de evidencia que no pueden faltar en el CV (logros de mayor impacto, alcance, progresión)"),
    paginas: z.number().describe("1 o 2. Dos si es un perfil senior, de liderazgo o ejecutivo con trayectoria relevante que no entra en una"),
    brechas: z.array(z.string()).describe("En español: qué no se puede mostrar porque no hay evidencia. Es para uso interno, no va al CV"),
  }),
  titular: z.string().describe("Título profesional honesto: nunca un cargo o nivel más alto que los que tuvo"),
  resumen: Citado.describe("3-4 líneas"),
  logros_clave: z.array(Citado).describe("Los 3 logros más relevantes para esta vacante"),
  habilidades: z.array(Citado).describe("8-14 habilidades, cada una con la evidencia donde se usó"),
  experiencias: z
    .array(
      z.object({
        indice: z.number().describe("Índice de la experiencia en el perfil (0-based)"),
        incluir: z.boolean().describe("false sólo para experiencias antiguas e irrelevantes que restan foco"),
        logros: z.array(Citado).describe("Bullets en formato acción + contexto + resultado; cada uno cita evidencia de ESTA experiencia o respuestas P"),
      }),
    )
    .describe("Una entrada por cada experiencia del perfil, en el mismo orden"),
  cambios_clave: z.array(z.string()).describe("Qué se ajustó respecto del CV original y por qué, en español"),
  recomendaciones_formulario: z.array(
    z.object({ campo: z.string(), respuesta_sugerida: z.string().describe("Texto listo para copiar y pegar"), por_que: z.string(), tip: z.string() }),
  ),
});
export type RedaccionIA = z.infer<typeof RedaccionIASchema>;
export type Estrategia = RedaccionIA["estrategia"];

export const REDACCION_EDITORIAL = [
  "titular",
  "resumen.texto",
  "logros_clave.*.texto",
  "experiencias.*.logros.*.texto",
  "cambios_clave.*",
  "recomendaciones_formulario.*.respuesta_sugerida",
  "recomendaciones_formulario.*.por_que",
  "recomendaciones_formulario.*.tip",
];

export type MotivoQuitado =
  | "cifra_sin_respaldo"
  | "cifra_de_otra_empresa"
  | "evidencia_de_otra_experiencia"
  | "anios_inflados"
  | "sin_evidencia"
  | "habilidad_sin_respaldo"
  | "duplicado"
  | "titular_inflado";
export type Quitado = { donde: string; texto: string; motivo: MotivoQuitado; detalle: string };
export type Repuesto = { donde: string; texto: string; evidencia: string; motivo: "esencial" | "incluir_reciente" | "experiencia_vacia" };

export type ControlHechos = { quitados: Quitado[]; repuestos: Repuesto[]; citas: Record<string, string[]> };

/* ---------- Ayudas ---------- */

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9%$€+#]+/g, " ").trim();

/** Parecido por palabras (Jaccard). Dos bullets con 80% de palabras en común dicen lo mismo. */
export function parecido(a: string, b: string): number {
  const A = new Set(norm(a).split(" ").filter((w) => w.length > 2));
  const B = new Set(norm(b).split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter += 1;
  return inter / (A.size + B.size - inter);
}

/** Nivel de un cargo: los de Match y, arriba, VP y C-level (Match los junta como «ejecutivo»). */
export function nivelDeCargo(t: string): number {
  if (/\b(chief|ceo|cmo|cfo|coo|cto|cpo|cro|cio|cdo)\b|\b(president|presidente|presidenta)\b/i.test(t) && !/\bvice/i.test(t)) return SENIORITY_ORDER.length + 1;
  if (/\b(vp|svp|evp|vice ?president|vicepresident[ea])\b/i.test(t)) return SENIORITY_ORDER.length;
  const s = seniorityFromTitle(t);
  return s ? SENIORITY_ORDER.indexOf(s) : -1;
}
const idxSen = nivelDeCargo;

/** Oraciones de un texto (para sacar sólo la que tiene el problema del resumen). */
const oraciones = (t: string) => t.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [t];

/**
 * Evidencia esencial: la que la estrategia pidió conservar, la que prueba un requisito cumplido y la del alcance
 * (equipo, presupuesto, mercados, gestión de gestores) de las experiencias de liderazgo.
 */
export function evidenciaEsencial(career: CareerProfile, cruce: Cruce | null, estrategia: Estrategia | null): string[] {
  const existe = new Set(career.evidencias.map((e) => e.id));
  const ids = new Set<string>();
  for (const id of estrategia?.conservar ?? []) if (existe.has(id)) ids.add(id);
  for (const r of cruce?.requisitos ?? []) if (r.estado === "cumple" && r.peso >= 10) for (const id of r.evidencias.slice(0, 1)) ids.add(id);
  for (const x of career.experiencias) {
    if (!x.liderazgo) continue;
    for (const id of x.ids) {
      const ev = career.evidencias.find((e) => e.id === id);
      if (!ev || ev.tipo !== "logro") continue;
      const alcance = ev.metricas.some((m) => m.unidad === "personas" || m.unidad === "mercados") || (x.alcance.presupuesto && ev.metricas.some((m) => m.texto === x.alcance.presupuesto?.texto));
      if (alcance || /\b(managers?|gerentes|jefes)\b/i.test(ev.texto)) ids.add(id);
    }
  }
  return [...ids];
}

/* ---------- Control de hechos ---------- */

/**
 * Deja sólo lo que se puede respaldar y lo pasa al formato de siempre (`Generation`), así el CV se arma
 * con `buildCvDoc` como hasta ahora. Devuelve qué se sacó y qué se repuso, para mostrarlo y para medir.
 */
export function controlarHechos(
  gen: RedaccionIA,
  profile: Profile,
  career: CareerProfile,
  opts: { cruce?: Cruce | null; hoy?: Date; terminosVacante?: string[] } = {},
): { generation: Generation; control: ControlHechos } {
  const hoy = opts.hoy ?? new Date();
  const quitados: Quitado[] = [];
  const repuestos: Repuesto[] = [];
  const citas: Record<string, string[]> = {};
  const porId = new Map(career.evidencias.map((e) => [e.id, e]));
  const existe = (id: string) => porId.has(id);

  /** Ids válidos para un texto: existen y, si es un bullet de una experiencia, son de esa experiencia o respuestas. */
  const validos = (ids: string[], experiencia: number | null) =>
    [...new Set(ids.map((x) => x.trim().toUpperCase().replace(/^E(\d+)\.C$/, "E$1.c").replace(/^E(\d+)\.D$/, "E$1.d")))].filter(
      (id) => existe(id) && (experiencia === null || porId.get(id)!.experiencia === experiencia || porId.get(id)!.experiencia === null),
    );

  /** null si el texto pasa; si no, el motivo. */
  const revisar = (texto: string, ids: string[]): Omit<Quitado, "donde" | "texto"> | null => {
    const malas = cifrasSinRespaldo(texto, ids, career);
    const otra = malas.find((m) => m.motivo === "otra_empresa");
    if (otra) return { motivo: "cifra_de_otra_empresa", detalle: otra.texto };
    if (malas.length) return { motivo: "cifra_sin_respaldo", detalle: malas[0].texto };
    const anios = aniosInflados(texto, career);
    if (anios.length) return { motivo: "anios_inflados", detalle: `${anios[0].texto} (por fechas: ${anios[0].calculado})` };
    return null;
  };

  // Titular: nunca un nivel más alto que los cargos que tuvo.
  const maxNivel = Math.max(-1, ...profile.experiencia.map((e) => idxSen(e.cargo)), idxSen(profile.titulo));
  let titular = gen.titular.trim();
  if (titular && idxSen(titular) > maxNivel) {
    quitados.push({ donde: "titular", texto: titular, motivo: "titular_inflado", detalle: "Sube el nivel por encima de los cargos que tuviste" });
    titular = profile.titulo.trim() || profile.experiencia[0]?.cargo || "";
  }

  // Resumen: se sacan sólo las oraciones con un problema.
  const resumenIds = validos(gen.resumen.evidencias, null);
  const resumen = oraciones(gen.resumen.texto)
    .filter((o) => {
      const p = revisar(o, resumenIds);
      if (p) quitados.push({ donde: "resumen", texto: o, ...p });
      return !p;
    })
    .join(" ");
  citas.resumen = resumenIds;

  // Logros clave: cada uno necesita evidencia; sin repetidos.
  const logrosClave: string[] = [];
  gen.logros_clave.forEach((l, i) => {
    const ids = validos(l.evidencias, null);
    const texto = l.texto.trim();
    if (!texto) return;
    if (!ids.length) return quitados.push({ donde: `logros_clave.${i}`, texto, motivo: "sin_evidencia", detalle: "No cita evidencia" });
    const p = revisar(texto, ids);
    if (p) return quitados.push({ donde: `logros_clave.${i}`, texto, ...p });
    if (logrosClave.some((x) => parecido(x, texto) >= 0.8)) return quitados.push({ donde: `logros_clave.${i}`, texto, motivo: "duplicado", detalle: "Repite otro logro clave" });
    citas[`logros_clave.${logrosClave.length}`] = ids;
    logrosClave.push(texto);
  });

  // Habilidades: con evidencia de uso, o que figuren tal cual en el perfil.
  const textoPerfil = norm(career.evidencias.map((e) => e.texto).join(" \n "));
  const terminos = new Set((opts.terminosVacante ?? []).map(norm));
  const habilidades: string[] = [];
  for (const h of gen.habilidades) {
    const texto = h.texto.trim();
    if (!texto || habilidades.some((x) => norm(x) === norm(texto))) continue;
    const ids = validos(h.evidencias, null);
    const nombrada = ` ${textoPerfil} `.includes(` ${norm(texto)} `);
    // Un término sacado de la vacante sólo entra si figura en el perfil o en las respuestas: citar un logro cualquiera no alcanza.
    const deLaVacante = terminos.has(norm(texto));
    const usada = ids.some((id) => porId.get(id)!.tipo === "logro" || porId.get(id)!.tipo === "respuesta");
    if (!nombrada && (deLaVacante || !usada)) {
      quitados.push({ donde: "habilidades", texto, motivo: "habilidad_sin_respaldo", detalle: "No aparece en tu experiencia ni en tus respuestas" });
      continue;
    }
    citas[`habilidades.${habilidades.length}`] = ids;
    habilidades.push(texto);
  }

  // Experiencias: bullets con evidencia de esa misma experiencia, sin cifras ajenas ni repetidos.
  const porIndice = new Map(gen.experiencias.map((e) => [e.indice, e]));
  const todos: string[] = [];
  const experiencias: Generation["experiencias"] = profile.experiencia.map((exp, i) => {
    const g = porIndice.get(i);
    const logros: string[] = [];
    (g?.logros ?? []).forEach((l, j) => {
      const texto = l.texto.trim();
      if (!texto) return;
      const ids = validos(l.evidencias, i);
      const ajenos = l.evidencias.filter((x) => existe(x.trim().toUpperCase()) && !ids.includes(x.trim().toUpperCase()));
      if (!ids.length) {
        return quitados.push({ donde: `experiencias.${i}.${j}`, texto, motivo: ajenos.length ? "evidencia_de_otra_experiencia" : "sin_evidencia", detalle: ajenos.length ? `Cita evidencia de otra experiencia (${ajenos.join(", ")})` : "No cita evidencia de esta experiencia" });
      }
      const p = revisar(texto, ids);
      if (p) return quitados.push({ donde: `experiencias.${i}.${j}`, texto, ...p });
      if (todos.some((x) => parecido(x, texto) >= 0.8)) return quitados.push({ donde: `experiencias.${i}.${j}`, texto, motivo: "duplicado", detalle: "Repite otro bullet" });
      citas[`experiencias.${i}.${logros.length}`] = ids;
      logros.push(texto);
      todos.push(texto);
    });

    // Una experiencia reciente (o de liderazgo en los últimos 15 años) no se saca: es la progresión de carrera.
    const ini = mesDe(exp.inicio, "inicio", hoy);
    const fin = mesDe(exp.fin, "fin", hoy) ?? ini;
    const ahora = hoy.getUTCFullYear() * 12 + hoy.getUTCMonth();
    const reciente = fin !== null && ahora - fin < 10 * 12;
    const liderazgoReciente = fin !== null && ahora - fin < 15 * 12 && career.experiencias[i]?.liderazgo;
    let incluir = g?.incluir !== false;
    if (!incluir && (reciente || liderazgoReciente)) {
      incluir = true;
      repuestos.push({ donde: `experiencias.${i}`, texto: `${exp.cargo} en ${exp.empresa}`, evidencia: `E${i + 1}.c`, motivo: "incluir_reciente" });
    }
    // Si se incluye y el control la dejó vacía, vuelven los logros originales: son de la fuente.
    if (incluir && !logros.length && exp.logros.length) {
      exp.logros.slice(0, 3).forEach((orig, j) => {
        const texto = orig.replace(/\(dato aportado por la persona[^)]*\)\s*$/, "").trim();
        logros.push(texto);
        citas[`experiencias.${i}.${j}`] = [`E${i + 1}.${j + 1}`];
        repuestos.push({ donde: `experiencias.${i}`, texto, evidencia: `E${i + 1}.${j + 1}`, motivo: "experiencia_vacia" });
      });
    }
    return { indice: i, incluir, logros };
  });

  // Control de regresión: la evidencia esencial tiene que seguir en el CV (citada en algún lado).
  const citados = new Set(Object.values(citas).flat());
  for (const id of evidenciaEsencial(career, opts.cruce ?? null, gen.estrategia)) {
    if (citados.has(id)) continue;
    const ev = porId.get(id);
    if (!ev || ev.experiencia === null || ev.tipo !== "logro") continue;
    const x = experiencias[ev.experiencia];
    if (!x.incluir) continue;
    if (x.logros.some((l) => parecido(l, ev.texto) >= 0.5)) continue;
    citas[`experiencias.${ev.experiencia}.${x.logros.length}`] = [id];
    x.logros.push(ev.texto);
    repuestos.push({ donde: `experiencias.${ev.experiencia}`, texto: ev.texto, evidencia: id, motivo: "esencial" });
  }

  return {
    generation: {
      titular,
      resumen,
      logros_clave: logrosClave,
      habilidades,
      experiencias,
      cambios_clave: gen.cambios_clave,
      recomendaciones_formulario: gen.recomendaciones_formulario,
    },
    control: { quitados, repuestos, citas },
  };
}
