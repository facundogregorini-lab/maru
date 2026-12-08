import type { Analysis, Elegibilidad, RequisitoIA, RequisitoVacante } from "../schemas";
import { z } from "zod";
import { AnalysisIASchema } from "../schemas";

/**
 * Lectura de la vacante del CV V2 (docs/CV-V2.md, etapa 2). La IA clasifica los requisitos;
 * el código fija ids, pesos que suman 100 y separa la elegibilidad del puntaje.
 */

const ELEGIBILIDAD_EN_REQUISITO = /\b(visa|sponsor(ship)?|work (permit|authori[sz]ation)|authori[sz]ed to work|permiso de trabajo|ciudadan[íi]a|citizen(ship)?|itar|security clearance|clearance|green card|residen(cia|cy|te)|relocat|on-?site only|100% presencial)\b/i;

/** Reparte 100 puntos según la importancia (método del mayor resto): siempre suman exactamente 100. */
export function pesos(importancias: number[]): number[] {
  if (!importancias.length) return [];
  const imp = importancias.map((x) => (Number.isFinite(x) ? Math.min(10, Math.max(1, Math.round(x))) : 5));
  const total = imp.reduce((a, b) => a + b, 0);
  const crudo = imp.map((x) => (x / total) * 100);
  const base = crudo.map(Math.floor);
  let resto = 100 - base.reduce((a, b) => a + b, 0);
  const orden = crudo.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of orden) {
    if (resto <= 0) break;
    base[i] += 1;
    resto -= 1;
  }
  return base;
}

const clave = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+#]+/g, " ").trim();

type AnalysisIA = z.infer<typeof AnalysisIASchema>;

/**
 * Deja la lectura lista para el cruce: sin requisitos repetidos, permisos y ubicación fuera del puntaje
 * (pasan a elegibilidad), ids R1…Rn y pesos que suman 100. Si la IA no marcó ningún obligatorio,
 * no se inventa ninguno.
 */
export function normalizarAnalisis(a: AnalysisIA): Analysis {
  const vistos = new Set<string>();
  const elegibilidad: Elegibilidad[] = [...(a.elegibilidad ?? [])];
  const reqs: RequisitoIA[] = [];
  for (const r of a.requisitos ?? []) {
    const texto = r.texto.trim();
    const k = clave(texto);
    if (!k || vistos.has(k)) continue;
    vistos.add(k);
    if (ELEGIBILIDAD_EN_REQUISITO.test(texto)) {
      if (!elegibilidad.some((e) => clave(e.texto) === k)) elegibilidad.push({ tipo: "otro", texto, pais: "", obligatorio: r.tipo === "obligatorio", cita: r.cita });
      continue;
    }
    reqs.push({ ...r, texto, terminos: [...new Set((r.terminos ?? []).map((t) => t.trim()).filter(Boolean))].slice(0, 4), cita: (r.cita ?? "").trim().slice(0, 200) });
  }
  const p = pesos(reqs.map((r) => r.importancia));
  const requisitos: RequisitoVacante[] = reqs.map((r, i) => ({ ...r, id: `R${i + 1}`, peso: p[i] }));
  const elegVistos = new Set<string>();
  const elegLimpia = elegibilidad.filter((e) => {
    const k = `${e.tipo}:${clave(e.texto)}`;
    if (elegVistos.has(k)) return false;
    elegVistos.add(k);
    return true;
  });
  return {
    ...a,
    // Compatibilidad con lo que ya usa la lista plana (rematch, sesiones viejas).
    requisitos_clave: requisitos.length ? requisitos.map((r) => r.texto) : a.requisitos_clave,
    requisitos,
    elegibilidad: elegLimpia,
  };
}
