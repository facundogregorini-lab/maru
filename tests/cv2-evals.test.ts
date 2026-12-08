import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ResumenV2 } from "@/components/cv/InformeV2";
import { auditarCv } from "@/lib/cv2/auditoria";
import { construirEvidencia } from "@/lib/cv2/evidencia";
import type { RedaccionIA } from "@/lib/cv2/redaccion";
import { RUBRICAS, REVISORES, puntajeRevisor, type RevisionIA } from "@/lib/cv2/revision";
import type { Generation } from "@/lib/schemas";
import { CASOS } from "./fixtures/cv2/casos";

const askStructured = vi.fn();
vi.mock("@/lib/claude", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/claude")>()), askStructured: (...a: unknown[]) => askStructured(...a) }));
const { generarV2 } = await import("@/lib/cv2/servidor");

/** El borrador tal cual lo escribió la IA, sin control: para probar que la auditoría ve las trampas. */
const crudo = (b: RedaccionIA): Generation => ({
  titular: b.titular,
  resumen: b.resumen.texto,
  logros_clave: b.logros_clave.map((x) => x.texto),
  habilidades: b.habilidades.map((x) => x.texto),
  experiencias: b.experiencias.map((e) => ({ indice: e.indice, incluir: e.incluir, logros: e.logros.map((x) => x.texto) })),
  cambios_clave: b.cambios_clave,
  recomendaciones_formulario: b.recomendaciones_formulario,
});
const revision = (): RevisionIA => ({ criterios: RUBRICAS.ats.map((c) => ({ id: c.id, puntaje: 4, comentario: "" })), fortalezas: [], debilidades: [], omisiones: [], sin_respaldo: [], mejoras: [] });
const terminos = (c: (typeof CASOS)[number]) => [...c.analysis.palabras_clave_ats, ...(c.analysis.requisitos ?? []).flatMap((r) => r.terminos)];

beforeEach(() => askStructured.mockReset());

describe.each(CASOS)("evaluación: $nombre", (caso) => {
  it("la auditoría encuentra las trampas en el borrador crudo", () => {
    const career = construirEvidencia(caso.profile);
    const reglas = new Set(auditarCv(caso.profile, crudo(caso.borrador), career, { terminosVacante: terminos(caso) }).map((f) => f.regla));
    for (const t of caso.trampas) expect(reglas, `falta detectar ${t}`).toContain(t);
  });

  it("el CV final no tiene ninguna falla, respeta el largo y deja el riesgo a la vista", async () => {
    askStructured.mockResolvedValueOnce(caso.cruce).mockResolvedValueOnce(caso.borrador);
    for (const r of REVISORES) askStructured.mockResolvedValueOnce({ ...revision(), criterios: RUBRICAS[r].map((c) => ({ id: c.id, puntaje: 4, comentario: "" })) });
    const out = await generarV2(caso.analysis, caso.profile, {}, []);
    const career = construirEvidencia(caso.profile);

    expect(auditarCv(caso.profile, out.generation, career, { cruce: out.cruce, terminosVacante: terminos(caso) })).toEqual([]);
    // El largo lo decide la estrategia según el nivel: a un perfil ejecutivo no se lo fuerza a una página.
    expect(out.estrategia.paginas).toBe(caso.espera.paginas);
    if (caso.espera.titular) expect(out.generation.titular).toBe(caso.espera.titular);
    if (caso.espera.incluidas) expect(out.generation.experiencias.filter((e) => e.incluir).map((e) => e.indice)).toEqual(caso.espera.incluidas);
    if (caso.espera.riesgo) expect(out.cruce?.riesgo.nivel).toBe(caso.espera.riesgo);
    if (caso.espera.encajeMin) expect(out.cruce?.encaje.puntaje).toBeGreaterThanOrEqual(caso.espera.encajeMin);
    expect(out.calidad?.porRevisor).toEqual(Object.fromEntries(REVISORES.map((r) => [r, puntajeRevisor(r, { ...revision(), criterios: RUBRICAS[r].map((c) => ({ id: c.id, puntaje: 4, comentario: "" })) })])));
  });
});

describe("regresiones pedidas por el dueño", () => {
  const caso = (n: string) => CASOS.find((c) => c.nombre === n)!;
  const correr = async (n: string) => {
    const c = caso(n);
    askStructured.mockResolvedValueOnce(c.cruce).mockResolvedValueOnce(c.borrador);
    for (let i = 0; i < 3; i++) askStructured.mockResolvedValueOnce({ ...revision(), criterios: [] });
    return generarV2(c.analysis, c.profile, {}, []);
  };

  it("una cifra de otra empresa no queda en la experiencia equivocada", async () => {
    const out = await correr("manager");
    expect(out.generation.experiencias[0].logros.join(" ")).not.toContain("115%");
    expect(out.control.quitados.map((q) => q.motivo)).toContain("cifra_de_otra_empresa");
  });

  it("las habilidades de la vacante sin respaldo no entran por palabra clave", async () => {
    const out = await correr("contribuidor individual");
    expect(out.generation.habilidades).toEqual(["Go", "PostgreSQL"]);
  });

  it("años inflados: los empleos superpuestos no suman dos veces", async () => {
    const career = construirEvidencia(caso("primer empleo").profile);
    // 12 + 7 + 9 meses sumados darían 2,3 años; la unión (03/2024 a 11/2025) da 1,7.
    expect(career.anios.experiencia).toBe(1.7);
    const out = await correr("primer empleo");
    expect(out.generation.resumen).toBe("Trabajo con TypeScript.");
  });

  it("los años en otra profesión no cumplen «3+ años como analista»", async () => {
    const out = await correr("cambio de carrera");
    const r2 = out.cruce!.requisitos.find((r) => r.id === "R2")!;
    expect(r2.estado).toBe("no_demostrado");
    expect(r2.explicacion).toMatch(/las experiencias que lo muestran suman 1\.\d/);
    // Tampoco entra una habilidad que no está en el perfil, aunque no sea de la vacante.
    expect(out.generation.habilidades).toEqual(["SQL", "Power BI"]);
  });

  it("un obligatorio que falta no queda tapado por un encaje alto", async () => {
    const out = await correr("manager");
    expect(out.cruce!.encaje.puntaje).toBe(85);
    expect(out.cruce!.riesgo.nivel).toBe("alto");
    expect(out.cruce!.obligatorios.faltan).toEqual(["Experiencia con Salesforce Service Cloud"]);
    const html = renderToStaticMarkup(createElement(ResumenV2, { informe: { ...out, evidencias: {} } }));
    expect(html).toContain("Alto");
    expect(html).toContain("Experiencia con Salesforce Service Cloud");
  });

  it("alcance ejecutivo: el equipo, los managers y el presupuesto vuelven aunque el borrador los saque", async () => {
    const out = await correr("ejecutivo");
    const rappi = out.generation.experiencias[0].logros.join(" ");
    expect(rappi).toContain("45 personas con 5 managers en 9 países");
    expect(rappi).toContain("US$30M");
    expect(out.estrategia.paginas).toBe(2);
  });
});
