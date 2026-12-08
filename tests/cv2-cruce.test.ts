import { describe, expect, it } from "vitest";
import { aniosGenericos, aniosPedidos, armarCruce, evidenciaParaIA, type CruceIA } from "@/lib/cv2/cruce";
import { construirEvidencia } from "@/lib/cv2/evidencia";
import type { Analysis, Profile, RequisitoVacante } from "@/lib/schemas";
import { analysis as base } from "./fixtures/cv/sample";

const HOY = new Date(Date.UTC(2026, 11, 8));

const profile: Profile = {
  nombre: "Ana Pérez", titulo: "Growth Manager", ubicacion: "Buenos Aires", email: "", telefono: "", linkedin_url: "", otros_links: [],
  resumen: "", aptitudes: ["SQL", "Tableau"], educacion: [], idiomas: [{ idioma: "Inglés", nivel: "C1" }], certificaciones: [],
  experiencia: [
    { empresa: "Mercado Libre", cargo: "Growth Manager", inicio: "01/2022", fin: "actual", ubicacion: "", descripcion: "", fragmentos_incompletos: [], logros: ["Lideré un equipo de 6 personas en adquisición paga", "Bajé el CAC 25% en 12 meses"] },
    { empresa: "Globant", cargo: "Marketing Analyst", inicio: "01/2020", fin: "12/2021", ubicacion: "", descripcion: "", fragmentos_incompletos: [], logros: ["Armé tableros de performance en Tableau"] },
  ],
};
const career = construirEvidencia(profile, { hoy: HOY, respuestas: [{ pregunta: "¿Manejaste presupuesto?", respuesta: "Sí, US$500k por año en Meta y Google" }] });

const R = (id: string, texto: string, peso: number, extra: Partial<RequisitoVacante> = {}): RequisitoVacante => ({
  id, texto, peso, tipo: "obligatorio", categoria: "experiencia", importancia: 5, explicito: true, terminos: [], cita: "", ...extra,
});

const analysis = (requisitos: RequisitoVacante[], elegibilidad: Analysis["elegibilidad"] = []): Analysis => ({ ...base, requisitos, elegibilidad });
const ia = (requisitos: Partial<CruceIA["requisitos"][number]>[], extra: Partial<CruceIA> = {}): CruceIA => ({
  requisitos: requisitos.map((r) => ({ id: "", estado: "cumple", evidencias: [], transferible: false, reciente: true, confianza: "alta", explicacion: "x", pregunta: "", ...r })),
  elegibilidad: [],
  contradicciones: [],
  ...extra,
});

describe("cruce requisito ↔ evidencia", () => {
  it("la respuesta de la persona es evidencia confirmada con id propio", () => {
    expect(career.evidencias.find((e) => e.id === "P1")).toMatchObject({ estado: "confirmado", fuente: "respuesta" });
    expect(evidenciaParaIA(career)).toContain("Años calculados por fechas (sin superposiciones): experiencia 7");
  });

  it("descarta ids que no existen y baja a desconocido lo que queda sin respaldo", () => {
    const c = armarCruce(analysis([R("R1", "Paid media", 100)]), career, ia([{ id: "R1", estado: "cumple", evidencias: ["E9.9"], pregunta: "¿Manejaste paid media?" }]));
    expect(c.requisitos[0]).toMatchObject({ estado: "desconocido", evidencias: [], confianza: "baja", pregunta: "¿Manejaste paid media?" });
    expect(c.encaje.puntaje).toBe(0);
  });

  it("los años se cuentan por fechas: la IA no los estira", () => {
    expect(aniosPedidos("8+ years of growth marketing")).toBe(8);
    expect(aniosPedidos("Más de 10 años liderando equipos")).toBe(10);
    expect(aniosPedidos("Experiencia en SQL")).toBeNull();
    // Años de carrera (se miden con todo el perfil) frente a años en un área (sólo las experiencias citadas).
    expect(aniosGenericos("5+ years of experience")).toBe(true);
    expect(aniosGenericos("Al menos 8 años de experiencia laboral")).toBe(true);
    expect(aniosGenericos("3+ años como analista de datos")).toBe(false);
    expect(aniosGenericos("8+ years of growth marketing")).toBe(false);
    const c = armarCruce(
      analysis([R("R1", "8+ years of growth marketing", 50), R("R2", "6+ años de experiencia", 30), R("R3", "8+ years leading teams", 20, { categoria: "liderazgo" })]),
      career,
      ia([
        { id: "R1", estado: "cumple", evidencias: ["E1.1", "E2.1"] },
        { id: "R2", estado: "cumple", evidencias: ["E1.1"] },
        { id: "R3", estado: "cumple", evidencias: ["E1.1"] },
      ]),
    );
    expect(c.requisitos.map((r) => r.estado)).toEqual(["parcial", "cumple", "no_demostrado"]);
    expect(c.requisitos[2].explicacion).toBe("Pide 8 años y el perfil suma 5 liderando equipos, contados por fechas.");
  });

  it("un obligatorio sin cumplir no queda escondido detrás de un encaje alto", () => {
    const c = armarCruce(
      analysis([R("R1", "Paid acquisition", 45), R("R2", "Liderazgo de equipos", 45), R("R3", "Experiencia en fintech regulada", 10)]),
      career,
      ia([
        { id: "R1", estado: "cumple", evidencias: ["E1.1", "E1.2"] },
        { id: "R2", estado: "cumple", evidencias: ["E1.1"] },
        { id: "R3", estado: "no_demostrado" },
      ]),
    );
    expect(c.encaje.puntaje).toBe(90);
    expect(c.obligatorios).toEqual({ total: 3, cumplidos: 2, faltan: ["Experiencia en fintech regulada"] });
    expect(c.riesgo.nivel).toBe("alto");
    expect(c.riesgo.motivos).toEqual(["Obligatorio sin demostrar: Experiencia en fintech regulada"]);
  });

  it("la elegibilidad va aparte del puntaje y nunca se da por cumplida sin dato", () => {
    const c = armarCruce(
      analysis([R("R1", "Paid acquisition", 100, { tipo: "deseable" })], [
        { tipo: "autorizacion_trabajo", texto: "Authorized to work in the US", pais: "US", obligatorio: true, cita: "" },
        { tipo: "presencialidad", texto: "Hybrid in NYC", pais: "US", obligatorio: false, cita: "" },
      ]),
      career,
      ia([{ id: "R1", estado: "cumple", evidencias: ["E1.1"] }]),
    );
    expect(c.encaje.puntaje).toBe(100);
    expect(c.elegibilidad.map((e) => e.estado)).toEqual(["desconocido", "desconocido"]);
    expect(c.riesgo).toEqual({ nivel: "medio", motivos: ["Confirmá: Authorized to work in the US"] });
    const no = armarCruce(analysis([], [{ tipo: "ciudadania", texto: "U.S. citizenship (ITAR)", pais: "US", obligatorio: true, cita: "" }]), career, ia([], { elegibilidad: [{ indice: 0, estado: "no_cumple", explicacion: "" }] }));
    expect(no.riesgo.nivel).toBe("alto");
  });

  it("lo que sólo respalda un CV armado por Maru queda a medias", () => {
    const viejo = construirEvidencia(profile, { hoy: HOY, fuente: "cv_de_maru" });
    const c = armarCruce(analysis([R("R1", "Paid acquisition", 100)]), viejo, ia([{ id: "R1", estado: "cumple", evidencias: ["E1.1"] }]));
    expect(c.requisitos[0]).toMatchObject({ estado: "parcial", confianza: "baja" });
    expect(c.encaje.puntaje).toBe(50);
  });

  it("las preguntas de más impacto primero y las contradicciones del perfil se suman", () => {
    const conDup = construirEvidencia(
      { ...profile, experiencia: [...profile.experiencia, { ...profile.experiencia[1], inicio: "06/2021", fin: "06/2022" }] },
      { hoy: HOY },
    );
    const c = armarCruce(
      analysis([R("R1", "SEO", 10, { tipo: "deseable" }), R("R2", "Lifecycle marketing", 40), R("R3", "B2B SaaS", 50, { tipo: "deseable" })]),
      conDup,
      ia([
        { id: "R1", estado: "desconocido", pregunta: "¿Trabajaste SEO?" },
        { id: "R2", estado: "parcial", evidencias: ["E1.2"], pregunta: "¿Hiciste campañas de retención?" },
        { id: "R3", estado: "desconocido", pregunta: "¿Vendiste a empresas?" },
      ]),
    );
    expect(c.preguntas.map((p) => p.requisito)).toEqual(["R3", "R2", "R1"]);
    expect(c.contradicciones.map((x) => x.detalle)).toEqual(["Marketing Analyst en Globant figura dos veces con fechas superpuestas"]);
  });
});
