/**
 * Evaluación en vivo del CV V2 (docs/CV-V2.md, etapa 8): corre los casos de `tests/fixtures/cv2/casos.ts`
 * (datos ficticios) con la IA real y audita cada CV final. Gasta créditos de IA: correrla sólo con un tope
 * aprobado por el dueño (`docs/IMPORTACIONES.md`).
 *
 *   npx tsx scripts/cv-eval.ts --max-usd=1.5 [--casos=ejecutivo,manager]
 *
 * La clave va como variable de entorno o secret de GitHub Actions, nunca como argumento.
 * Sale con código 1 si algún CV final tiene fallas.
 */
import { auditarCv } from "../src/lib/cv2/auditoria";
import { construirEvidencia } from "../src/lib/cv2/evidencia";
import { generarV2 } from "../src/lib/cv2/servidor";
import { CASOS } from "../tests/fixtures/cv2/casos";

/** Peor caso por CV (Sonnet ×3, Haiku ×10, editoriales): no se arranca uno si no entra en lo que queda. */
const PEOR_CASO_USD = 0.6;

function arg(nombre: string): string | undefined {
  return process.argv.find((a) => a.startsWith(`--${nombre}=`))?.split("=")[1];
}

async function main() {
  const tope = Number(arg("max-usd") ?? "");
  if (!Number.isFinite(tope) || tope <= 0 || tope > 5) throw new Error("Pasá --max-usd con el tope aprobado (hasta 5).");
  const nombres = arg("casos")?.split(",");
  const casos = CASOS.filter((c) => !nombres || nombres.includes(c.nombre.replace(/ /g, "_")) || nombres.includes(c.nombre));

  let gastado = 0;
  let conFallas = 0;
  for (const caso of casos) {
    if (gastado + PEOR_CASO_USD > tope) {
      console.log(`Corte por tope: US$${gastado.toFixed(3)} gastados de US$${tope}.`);
      break;
    }
    const inicio = Date.now();
    let usd = 0;
    const out = await generarV2(caso.analysis, caso.profile, {}, [], { onUsage: (u) => (usd += u.usd) });
    gastado += usd;
    const terminos = [...caso.analysis.palabras_clave_ats, ...(caso.analysis.requisitos ?? []).flatMap((r) => r.terminos)];
    const fallas = auditarCv(caso.profile, out.generation, construirEvidencia(caso.profile), { cruce: out.cruce, terminosVacante: terminos });
    if (fallas.length) conFallas += 1;
    console.log(
      JSON.stringify({
        caso: caso.nombre,
        fallas: fallas.map((f) => `${f.regla}@${f.donde}`),
        encaje: out.cruce?.encaje.puntaje ?? null,
        riesgo: out.cruce?.riesgo.nivel ?? null,
        calidad: out.calidad?.puntaje ?? null,
        porRevisor: out.calidad?.porRevisor ?? null,
        ciclos: out.ciclos.map((c) => `${c.n}:${c.motivo}`),
        quitados: out.control.quitados.length,
        repuestos: out.control.repuestos.length,
        paginas: out.estrategia.paginas,
        segundos: Math.round((Date.now() - inicio) / 1000),
        usd: Number(usd.toFixed(4)),
      }),
    );
  }
  console.log(`Total: US$${gastado.toFixed(3)} · ${conFallas} de ${casos.length} con fallas.`);
  if (conFallas) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
