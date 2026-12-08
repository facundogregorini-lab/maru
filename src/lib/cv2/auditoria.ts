import type { Generation, Profile } from "../schemas";
import type { Cruce } from "./cruce";
import { aniosInflados, cifrasSinRespaldo, extraerMetricas, mesDe, mismaMetrica, type CareerProfile } from "./evidencia";
import { evidenciaEsencial, nivelDeCargo, parecido } from "./redaccion";

/**
 * Auditoría del CV final (docs/CV-V2.md, etapa 8). Mira sólo el texto que va a salir, sin las citas
 * de la redacción: es un segundo control, independiente del primero, para las evaluaciones y regresiones.
 * Una lista vacía quiere decir que no encontró ninguna de las fallas que el dueño pidió evitar.
 */

export type ReglaAuditoria =
  | "cifra_de_otra_empresa"
  | "cifra_inventada"
  | "habilidad_de_la_vacante_sin_respaldo"
  | "anios_inflados"
  | "titular_inflado"
  | "duplicado"
  | "experiencia_reciente_omitida"
  | "alcance_perdido"
  | "obligatorio_oculto";

export type Falla = { regla: ReglaAuditoria; donde: string; detalle: string };

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+#.]+/g, " ").trim();

/** Todo lo que la persona dijo de sí: perfil y respuestas. Contra esto se mide una habilidad. */
function corpus(profile: Profile, career: CareerProfile): string {
  const partes = [
    profile.titulo,
    profile.resumen,
    ...profile.aptitudes,
    ...profile.experiencia.flatMap((e) => [e.cargo, e.descripcion, ...e.logros]),
    ...profile.educacion.map((e) => e.titulo),
    ...profile.certificaciones.map((c) => c.nombre),
    ...career.evidencias.filter((e) => e.tipo === "respuesta").map((e) => e.texto),
  ];
  return ` ${norm(partes.join(" \n "))} `;
}

export function auditarCv(
  profile: Profile,
  gen: Generation,
  career: CareerProfile,
  opts: { cruce?: Cruce | null; terminosVacante?: string[]; hoy?: Date } = {},
): Falla[] {
  const fallas: Falla[] = [];
  const respuestas = career.evidencias.filter((e) => e.tipo === "respuesta").map((e) => e.id);
  const todas = career.evidencias.map((e) => e.id);

  // 1. Cifras: las de cada experiencia, sólo de esa experiencia (o de las respuestas); las demás, de algún lado.
  for (const e of gen.experiencias.filter((x) => x.incluir)) {
    const propias = [...(career.experiencias[e.indice]?.ids ?? []), ...respuestas];
    e.logros.forEach((t, j) => {
      for (const c of cifrasSinRespaldo(t, propias, career)) {
        fallas.push({ regla: c.motivo === "otra_empresa" ? "cifra_de_otra_empresa" : "cifra_inventada", donde: `experiencias.${e.indice}.${j}`, detalle: c.texto });
      }
    });
  }
  const generales: [string, string][] = [["titular", gen.titular], ["resumen", gen.resumen], ...gen.logros_clave.map((t, i): [string, string] => [`logros_clave.${i}`, t])];
  for (const [donde, t] of generales) {
    for (const c of cifrasSinRespaldo(t, todas, career)) fallas.push({ regla: "cifra_inventada", donde, detalle: c.texto });
    for (const a of aniosInflados(t, career)) fallas.push({ regla: "anios_inflados", donde, detalle: `${a.texto} (calculado: ${a.calculado})` });
  }

  // 2. Habilidades que son términos de la vacante y que la persona nunca mencionó.
  const texto = corpus(profile, career);
  const terminos = new Set((opts.terminosVacante ?? []).map(norm).filter(Boolean));
  for (const h of gen.habilidades) {
    const n = norm(h);
    if (terminos.has(n) && !texto.includes(` ${n} `)) fallas.push({ regla: "habilidad_de_la_vacante_sin_respaldo", donde: "habilidades", detalle: h });
  }

  // 3. Titular por encima del nivel de los cargos que tuvo.
  const maximo = Math.max(-1, ...profile.experiencia.map((e) => nivelDeCargo(e.cargo)), nivelDeCargo(profile.titulo));
  if (nivelDeCargo(gen.titular) > maximo) fallas.push({ regla: "titular_inflado", donde: "titular", detalle: gen.titular });

  // 4. El mismo logro dos veces.
  const bullets = [...gen.logros_clave.map((t, i) => ({ donde: `logros_clave.${i}`, t })), ...gen.experiencias.filter((e) => e.incluir).flatMap((e) => e.logros.map((t, j) => ({ donde: `experiencias.${e.indice}.${j}`, t })))];
  for (let i = 0; i < bullets.length; i++) {
    for (let j = i + 1; j < bullets.length; j++) {
      // Un logro clave puede repetir uno de la experiencia: es el resumen de arriba. Dentro de las experiencias, no.
      if (bullets[i].donde.startsWith("logros_clave") !== bullets[j].donde.startsWith("logros_clave")) continue;
      if (parecido(bullets[i].t, bullets[j].t) >= 0.8) fallas.push({ regla: "duplicado", donde: bullets[j].donde, detalle: `Repite ${bullets[i].donde}` });
    }
  }

  // 5. Experiencias de los últimos 10 años que quedaron afuera.
  const hoy = opts.hoy ?? new Date();
  const limite = hoy.getUTCFullYear() * 12 + hoy.getUTCMonth() - 120;
  for (const e of gen.experiencias.filter((x) => !x.incluir)) {
    const p = profile.experiencia[e.indice];
    const fin = p ? mesDe(p.fin, "fin", hoy) : null;
    if (p && fin !== null && fin >= limite) fallas.push({ regla: "experiencia_reciente_omitida", donde: `experiencias.${e.indice}`, detalle: `${p.cargo} en ${p.empresa}` });
  }

  // 6. El alcance de liderazgo (equipo, presupuesto, mercados) tiene que seguir en el CV.
  const cifrasCv = extraerMetricas([gen.titular, gen.resumen, ...bullets.map((b) => b.t)].join("\n"));
  for (const id of evidenciaEsencial(career, null, null)) {
    const ev = career.evidencias.find((e) => e.id === id);
    if (!ev?.metricas.length) continue;
    if (!ev.metricas.some((m) => cifrasCv.some((c) => mismaMetrica(m, c)))) fallas.push({ regla: "alcance_perdido", donde: id, detalle: ev.texto });
  }

  // 7. Un obligatorio que falta no puede quedar tapado por un encaje alto.
  const c = opts.cruce;
  if (c && c.obligatorios.faltan.length && c.riesgo.nivel === "bajo") {
    fallas.push({ regla: "obligatorio_oculto", donde: "cruce", detalle: `Faltan ${c.obligatorios.faltan.length} obligatorios con riesgo bajo` });
  }
  if (c?.elegibilidad.some((e) => e.obligatorio && e.estado === "no_cumple") && c.riesgo.nivel !== "alto") {
    fallas.push({ regla: "obligatorio_oculto", donde: "cruce", detalle: "Una condición excluyente no se cumple y el riesgo no es alto" });
  }
  return fallas;
}
