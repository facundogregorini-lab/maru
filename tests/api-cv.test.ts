import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PDF_MIME } from "@/lib/cvSource";
import type { Profile } from "@/lib/schemas";
import { signedIn } from "./session-helpers";

// Simulamos sólo la llamada a la IA y la lectura de la vacante; la validación del CV es la real.
const askStructured = vi.fn();
vi.mock("@/lib/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/claude")>();
  return {
    ...actual,
    askStructured: (...args: unknown[]) => askStructured(...args),
    jobBlock: async () => ({ type: "text", text: "<vacante>Head of Growth</vacante>" }),
  };
});

const { POST: profilePOST } = await import("@/app/api/profile/route");
const { POST: analyzePOST } = await import("@/app/api/analyze/route");
const { POST: generatePOST } = await import("@/app/api/generate/route");

const pdfBase64 = readFileSync(new URL("./fixtures/cv.pdf", import.meta.url)).toString("base64");
const onlyPdf = { source: { kind: "cv", fileBase64: pdfBase64, mimeType: PDF_MIME } };

const profile: Profile = {
  nombre: "Ana Pérez",
  titulo: "Growth Lead",
  ubicacion: "Buenos Aires",
  email: "ana@mail.com",
  telefono: "",
  linkedin_url: "",
  otros_links: [],
  resumen: "",
  aptitudes: [],
  experiencia: [
    { empresa: "Tucán", cargo: "Head of Growth", inicio: "05/2021", fin: "10/2024", ubicacion: "", descripcion: "", logros: ["x"], fragmentos_incompletos: [] },
  ],
  educacion: [],
  idiomas: [],
  certificaciones: [],
};

const req = (body: unknown) => new Request("http://test/api", { method: "POST", headers: signedIn(), body: JSON.stringify(body) });

beforeEach(() => askStructured.mockReset());

describe("/api/profile", () => {
  it("solo PDF, sin texto pegado: lee el PDF y devuelve el perfil", async () => {
    askStructured.mockResolvedValue(profile);
    const res = await profilePOST(req(onlyPdf));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.profile.nombre).toBe("Ana Pérez");
    // El PDF llegó a la IA como documento.
    const content = askStructured.mock.calls[0][0].content;
    expect(content[0]).toMatchObject({ type: "document", source: { media_type: "application/pdf", data: pdfBase64 } });
  });

  it("acepta el formato de la versión anterior de la app", async () => {
    askStructured.mockResolvedValue(profile);
    const res = await profilePOST(req({ cvPdfBase64: pdfBase64 }));
    expect(res.status).toBe(200);
  });

  it("sin CV: error de CV faltante", async () => {
    const res = await profilePOST(req({ source: { kind: "cv" } }));
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("CV_MISSING");
    expect(askStructured).not.toHaveBeenCalled();
  });

  it("archivo que no es PDF: error específico", async () => {
    const res = await profilePOST(req({ source: { kind: "cv", fileBase64: Buffer.from("hola").toString("base64"), mimeType: PDF_MIME } }));
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("CV_INVALID");
  });

  it("acepta experiencia pegada como resumen aunque no traiga empresas o fechas", async () => {
    askStructured.mockResolvedValue({ ...profile, experiencia: [], educacion: [], titulo: "Analista de datos", aptitudes: ["SQL"] });
    const res = await profilePOST(req({ source: { kind: "texto", text: "Soy analista de datos. Trabajo con SQL y Python, construyo tableros y preparo reportes comerciales para equipos de ventas." } }));
    expect(res.status).toBe(200);
    expect((await res.json()).profile.experiencia).toEqual([]);
  });
  it("pide detalles sobre texto insuficiente sin llamarlo un archivo de imagen", async () => {
    askStructured.mockResolvedValue({ ...profile, titulo: "", experiencia: [], educacion: [] });
    const res = await profilePOST(req({ source: { kind: "texto", text: "Quiero trabajar y estoy buscando una oportunidad para aprender y crecer con un equipo." } }));
    expect((await res.json()).code).toBe("CV_NEEDS_DETAIL");
  });

  it("PDF sin texto legible (p. ej. Canva como imagen): pide pegar la experiencia", async () => {
    askStructured.mockResolvedValue({ ...profile, experiencia: [], educacion: [] });
    const res = await profilePOST(req(onlyPdf));
    expect(res.status).toBe(422);
    const data = await res.json();
    expect(data.code).toBe("CV_UNREADABLE");
    expect(data.error).toMatch(/pegá tu experiencia/i);
  });
});

describe("/api/analyze", () => {
  it.each([{}, { feedback: "" }, { feedback: "   " }])("acepta motivación opcional sin atribuir motivos: %j", async (feedback) => {
    askStructured.mockResolvedValue({ puesto: "Head of Growth" });
    const res = await analyzePOST(req({ jobUrl: "", ...onlyPdf, ...feedback }));
    expect(res.status).toBe(200);
    expect(askStructured.mock.calls[0][0].content[0].text).toContain("(sin completar)");
    expect(askStructured.mock.calls[0][0].system).toContain("sin atribuirle motivos personales");
  });
  it("solo PDF, sin texto pegado: no rechaza el CV", async () => {
    askStructured.mockResolvedValue({ puesto: "Head of Growth" });
    const res = await analyzePOST(req({ jobUrl: "", feedback: "Me encanta que…", ...onlyPdf }));
    expect(res.status).toBe(200);
    const content = askStructured.mock.calls[0][0].content;
    expect(content.some((b: { type: string }) => b.type === "document")).toBe(true);
  });
});

/** Una revisión con todos los criterios de su rúbrica en `n` (0-5). */
const revision = (n: number, mejoras: { donde: string; instruccion: string; evidencias: string[] }[] = []) => ({
  criterios: ["estructura", "fechas", "terminologia", "extraible", "obligatorios_visibles", "progresion", "escala", "credibilidad", "capacidades", "resultados", "liderazgo", "estrategia"].map((id) => ({ id, puntaje: n, comentario: "" })),
  fortalezas: [], debilidades: [], omisiones: [], sin_respaldo: [], mejoras,
});

describe("/api/generate", () => {
  it("genera sin motivación ni respuestas opcionales", async () => {
    askStructured.mockResolvedValue({ titular: "Growth Lead" });
    const res = await generatePOST(req({ jobUrl: "", profile, analysis: { preguntas: [{ id: "q1", pregunta: "¿Qué destacarías?" }] }, answers: {} }));
    expect(res.status).toBe(200);
    const { content, system } = askStructured.mock.calls[0][0];
    expect(content[1].text).toContain("(sin completar)");
    expect(content[2].text).toContain("(sin responder)");
    expect(system).toContain("sin inventar entusiasmo");
  });

  it("con la vacante leída por requisitos (V2): cruza, redacta citando evidencia y saca lo que no se respalda", async () => {
    const v2Profile: Profile = {
      ...profile,
      experiencia: [{ ...profile.experiencia[0], logros: ["Crecí los usuarios 40% en 2 años", "Lideré un equipo de 8 personas"] }],
    };
    askStructured
      .mockResolvedValueOnce({
        requisitos: [{ id: "R1", estado: "cumple", evidencias: ["E1.1"], transferible: false, reciente: true, confianza: "alta", explicacion: "Creció usuarios en Tucán.", pregunta: "" }],
        elegibilidad: [{ indice: 0, estado: "desconocido", explicacion: "" }],
        contradicciones: [],
      })
      .mockResolvedValueOnce({
        estrategia: { posicionamiento: "Growth con equipo a cargo", argumentos: [], conservar: ["E1.2"], paginas: 1, brechas: [] },
        titular: "Head of Growth",
        resumen: { texto: "Líder de growth con 15 años de experiencia. Crecí usuarios 40%.", evidencias: ["E1.1"] },
        logros_clave: [{ texto: "Crecí los usuarios 40% en 2 años", evidencias: ["E1.1"] }],
        habilidades: [{ texto: "Growth", evidencias: ["E1.1"] }, { texto: "Braze", evidencias: ["E1.1"] }],
        experiencias: [{ indice: 0, incluir: true, logros: [{ texto: "Crecí los usuarios 40% en 2 años", evidencias: ["E1.1"] }, { texto: "Bajé el churn 30%", evidencias: ["E1.1"] }] }],
        cambios_clave: ["Ordené por impacto."],
        recomendaciones_formulario: [],
      })
      .mockResolvedValue(revision(5));
    const analysis = {
      puesto: "Head of Growth", empresa: "Acme", idioma_vacante: "es", palabras_clave_ats: ["Braze"], campos_formulario: [],
      preguntas: [{ id: "q1", pregunta: "¿Qué destacarías?" }],
      requisitos: [{ id: "R1", texto: "Crecimiento de usuarios", tipo: "obligatorio", categoria: "experiencia", importancia: 8, explicito: true, terminos: ["Braze"], cita: "", peso: 100 }],
      elegibilidad: [{ tipo: "autorizacion_trabajo", texto: "Permiso para trabajar en EE. UU.", pais: "US", obligatorio: true, cita: "" }],
    };
    const res = await generatePOST(req({ jobUrl: "", profile: v2Profile, analysis, answers: { q1: "Lideré la expansión a Chile" } }));
    expect(res.status).toBe(200);
    const data = await res.json();
    // Cruce, redacción y tres revisores; con calidad alta no hace falta otro ciclo.
    expect(askStructured).toHaveBeenCalledTimes(5);
    expect(data.v2.calidad.porRevisor).toEqual({ ats: 100, recruiter: 100, hiring_manager: 100 });
    expect(data.v2.ciclos).toEqual([]);
    expect(askStructured.mock.calls[0][0].content[0].text).toContain("P1 | — | — | confirmado | ¿Qué destacarías? → Lideré la expansión a Chile");
    expect(askStructured.mock.calls[1][0].nivel).toBe("redaccion");
    expect(data.generation.resumen).toBe("Crecí usuarios 40%.");
    expect(data.generation.habilidades).toEqual(["Growth"]);
    expect(data.generation.experiencias[0].logros).toEqual(["Crecí los usuarios 40% en 2 años", "Lideré un equipo de 8 personas"]);
    expect(data.v2.cruce.encaje.puntaje).toBe(100);
    expect(data.v2.cruce.riesgo.nivel).toBe("medio");
    expect(data.v2.control.quitados.map((q: { motivo: string }) => q.motivo).sort()).toEqual(["anios_inflados", "cifra_sin_respaldo", "habilidad_sin_respaldo"]);
  });
});
