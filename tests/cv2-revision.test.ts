import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Analysis, Profile } from "@/lib/schemas";
import { RUBRICAS, aceptarRevision, calidad, comoRedaccion, estructura, mejorasPendientes, puntajeRevisor, type Calidad, type Revision, type RevisionIA, type Revisor } from "@/lib/cv2/revision";
import type { ControlHechos, RedaccionIA } from "@/lib/cv2/redaccion";
import { sampleCv } from "./fixtures/cv/sample";

const askStructured = vi.fn();
vi.mock("@/lib/claude", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/claude")>()), askStructured: (...a: unknown[]) => askStructured(...a) }));
const { generarV2, maxCiclos } = await import("@/lib/cv2/servidor");

const rev = (revisor: Revisor, n: number, extra: Partial<RevisionIA> = {}): Revision => {
  const r: RevisionIA = { criterios: RUBRICAS[revisor].map((c) => ({ id: c.id, puntaje: n, comentario: "" })), fortalezas: [], debilidades: [], omisiones: [], sin_respaldo: [], mejoras: [], ...extra };
  return { ...r, revisor, puntaje: puntajeRevisor(revisor, r) };
};
const control = (n = 0): ControlHechos => ({ quitados: Array.from({ length: n }, () => ({ donde: "x", texto: "x", motivo: "duplicado" as const, detalle: "" })), repuestos: [], citas: {} });
const cal = (ats: number, recruiter: number, hm: number): Calidad => calidad([rev("ats", ats), rev("recruiter", recruiter), rev("hiring_manager", hm)], { puntaje: 100 });

describe("puntajes de la revisión", () => {
  it("cada revisor promedia sus criterios (0-5) a 0-100 e ignora criterios ajenos", () => {
    expect(puntajeRevisor("ats", { ...rev("ats", 4), criterios: [...rev("ats", 4).criterios, { id: "inventado", puntaje: 0, comentario: "" }] })).toBe(80);
    expect(puntajeRevisor("recruiter", { ...rev("recruiter", 9) })).toBe(100);
    expect(puntajeRevisor("hiring_manager", { ...rev("hiring_manager", 3), criterios: [] })).toBe(0);
  });

  it("la calidad combina estructura (25%) y revisores (75%) y no se presenta como nota de un ATS", () => {
    const c = calidad([rev("ats", 4), rev("recruiter", 3), rev("hiring_manager", 2)], { puntaje: 80 });
    expect(c.puntaje).toBe(Math.round(80 * 0.25 + ((80 + 60 + 40) / 3) * 0.75));
    expect(c.explicacion).toContain("no la nota de un ATS real");
  });

  it("estructura: chequeos por código y largo según la estrategia", () => {
    const doc = sampleCv();
    expect(estructura(doc, 1).puntaje).toBeLessThan(100); // el CV de prueba no tiene teléfono ni educación
    const largo = { ...doc, experiencia: [{ ...doc.experiencia[0], bullets: Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, text: "x".repeat(200) })) }] };
    expect(estructura(largo, 1).fallas).toContain("Largo acorde al nivel (1 página)");
    expect(estructura(largo, 2).fallas).not.toContain("Largo acorde al nivel (2 páginas)");
  });
});

describe("aceptar una revisión", () => {
  it("sólo si mejora más que el ruido", () => {
    expect(aceptarRevision({ calidad: cal(3, 3, 3), control: control() }, { calidad: cal(4, 4, 4), control: control() })).toEqual({ ok: true, motivo: "mejora" });
    expect(aceptarRevision({ calidad: cal(3, 3, 3), control: control() }, { calidad: cal(3, 3, 3), control: control() }).motivo).toBe("sin_mejora");
  });

  it("no acepta que mejorar una mirada empeore otra (regresión)", () => {
    // El ATS sube mucho y el promedio mejora, pero el hiring manager pierde lo que valoraba.
    expect(aceptarRevision({ calidad: cal(2, 3, 4), control: control() }, { calidad: cal(5, 4, 3), control: control() })).toEqual({ ok: false, motivo: "baja_hiring_manager" });
  });

  it("no acepta una versión que el control de hechos tuvo que podar más", () => {
    expect(aceptarRevision({ calidad: cal(3, 3, 3), control: control(0) }, { calidad: cal(4, 4, 4), control: control(2) }).motivo).toBe("mas_sin_respaldo");
  });

  it("junta las mejoras de los tres sin repetir y convierte lo sin respaldo en un pedido de corrección", () => {
    const m = { donde: "resumen", instruccion: "Mostrá el tamaño del equipo", evidencias: ["E1.1"] };
    const out = mejorasPendientes([rev("ats", 3, { mejoras: [m] }), rev("recruiter", 3, { mejoras: [m], sin_respaldo: [{ texto: "líder global", motivo: "no hay evidencia de alcance global" }] })]);
    expect(out).toEqual([m, { donde: "cv", instruccion: "Sacá o corregí «líder global»: no hay evidencia de alcance global", evidencias: [] }]);
  });

  it("los ciclos van de 0 a 3, por defecto 2", () => {
    const antes = process.env.CV_MAX_CICLOS;
    delete process.env.CV_MAX_CICLOS;
    expect(maxCiclos()).toBe(2);
    process.env.CV_MAX_CICLOS = "9";
    expect(maxCiclos()).toBe(3);
    process.env.CV_MAX_CICLOS = "0";
    expect(maxCiclos()).toBe(0);
    if (antes === undefined) delete process.env.CV_MAX_CICLOS;
    else process.env.CV_MAX_CICLOS = antes;
  });

  it("comoRedaccion conserva las citas de cada frase", () => {
    const r = comoRedaccion(
      { titular: "t", resumen: "r", logros_clave: ["a"], habilidades: ["SQL"], experiencias: [{ indice: 0, incluir: true, logros: ["b"] }], cambios_clave: [], recomendaciones_formulario: [] },
      { quitados: [], repuestos: [], citas: { resumen: ["E1.1"], "logros_clave.0": ["E1.2"], "habilidades.0": ["A1"], "experiencias.0.0": ["E1.3"] } },
      { posicionamiento: "", argumentos: [], conservar: [], paginas: 1, brechas: [] },
    );
    expect([r.resumen.evidencias, r.logros_clave[0].evidencias, r.habilidades[0].evidencias, r.experiencias[0].logros[0].evidencias]).toEqual([["E1.1"], ["E1.2"], ["A1"], ["E1.3"]]);
  });
});

/* ---------- Ciclo completo con la IA simulada ---------- */

const profile: Profile = {
  nombre: "Ana", titulo: "Growth Manager", ubicacion: "", email: "ana@mail.test", telefono: "+54 11", linkedin_url: "", otros_links: [], resumen: "", aptitudes: ["SQL"],
  educacion: [{ institucion: "UBA", titulo: "Lic. en Economía", inicio: "2010", fin: "2015" }], idiomas: [], certificaciones: [],
  experiencia: [{ empresa: "Tucán", cargo: "Growth Manager", inicio: "01/2021", fin: "actual", ubicacion: "", descripcion: "", fragmentos_incompletos: [], logros: ["Crecí los usuarios 40%", "Lideré un equipo de 8 personas"] }],
};
const analysis = {
  puesto: "Head of Growth", empresa: "Acme", idioma_vacante: "es", pais_empresa: "AR", palabras_clave_ats: [], campos_formulario: [], preguntas: [], template_recomendado: "moderno", razon_template: "",
  requisitos: [{ id: "R1", texto: "Growth", tipo: "obligatorio", categoria: "experiencia", importancia: 8, explicito: true, terminos: [], cita: "", peso: 100 }],
  elegibilidad: [],
} as unknown as Analysis;
const cruceIA = { requisitos: [{ id: "R1", estado: "cumple", evidencias: ["E1.1"], transferible: false, reciente: true, confianza: "alta", explicacion: "", pregunta: "" }], elegibilidad: [], contradicciones: [] };
const borrador = (resumen: string): RedaccionIA => ({
  estrategia: { posicionamiento: "", argumentos: [], conservar: [], paginas: 1, brechas: [] },
  titular: "Growth Manager",
  resumen: { texto: resumen, evidencias: ["E1.1", "E1.2"] },
  logros_clave: [],
  habilidades: [{ texto: "SQL", evidencias: ["A1"] }],
  experiencias: [{ indice: 0, incluir: true, logros: [{ texto: "Crecí los usuarios 40%", evidencias: ["E1.1"] }, { texto: "Lideré un equipo de 8 personas", evidencias: ["E1.2"] }] }],
  cambios_clave: [],
  recomendaciones_formulario: [],
});
const mejora = [{ donde: "resumen", instruccion: "Mostrá el equipo", evidencias: ["E1.2"] }];
const tres = (n: number, mejoras = mejora) => ["ats", "recruiter", "hiring_manager"].map((r) => rev(r as Revisor, n, { mejoras }));

describe("generarV2 con revisión y ciclos", () => {
  beforeEach(() => {
    askStructured.mockReset();
    delete process.env.CV_MAX_CICLOS;
  });

  it("acepta una revisión que mejora y se detiene cuando se estanca (2 ciclos como máximo)", async () => {
    askStructured.mockResolvedValueOnce(cruceIA).mockResolvedValueOnce(borrador("Growth con foco en usuarios."));
    for (const r of tres(2)) askStructured.mockResolvedValueOnce(r);
    askStructured.mockResolvedValueOnce(borrador("Growth con un equipo de 8 personas."));
    for (const r of tres(3)) askStructured.mockResolvedValueOnce(r);
    askStructured.mockResolvedValueOnce(borrador("Growth y equipo."));
    for (const r of tres(3)) askStructured.mockResolvedValueOnce(r);
    const out = await generarV2(analysis, profile, {}, []);
    expect(out.ciclos.map((c) => [c.n, c.aceptado, c.motivo])).toEqual([[1, true, "mejora"], [2, false, "sin_mejora"]]);
    // Queda la versión aceptada, no la última.
    expect(out.generation.resumen).toBe("Growth con un equipo de 8 personas.");
    expect(out.calidad?.porRevisor.ats).toBe(60);
    expect(askStructured).toHaveBeenCalledTimes(2 + 3 + 4 + 4);
  });

  it("sin mejoras pendientes, con calidad alta o con CV_MAX_CICLOS=0 no itera", async () => {
    process.env.CV_MAX_CICLOS = "0";
    askStructured.mockResolvedValueOnce(cruceIA).mockResolvedValueOnce(borrador("Growth."));
    for (const r of tres(2)) askStructured.mockResolvedValueOnce(r);
    const out = await generarV2(analysis, profile, {}, []);
    expect(out.ciclos).toEqual([]);
    expect(askStructured).toHaveBeenCalledTimes(5);
  });

  it("si un revisor falla, el CV sale igual, sin iterar", async () => {
    askStructured.mockResolvedValueOnce(cruceIA).mockResolvedValueOnce(borrador("Growth."));
    askStructured.mockResolvedValueOnce(tres(2)[0]).mockRejectedValueOnce(new Error("timeout")).mockResolvedValueOnce(tres(2)[2]);
    const out = await generarV2(analysis, profile, {}, []);
    expect(out.generation.resumen).toBe("Growth.");
    expect(out.revisiones).toHaveLength(2);
    expect(out.ciclos).toEqual([]);
  });
});
