import { describe, expect, it } from "vitest";
import { normalizarAnalisis, pesos } from "@/lib/cv2/vacante";
import type { AnalysisIASchema, RequisitoIA } from "@/lib/schemas";
import type { z } from "zod";
import { analysis as base } from "./fixtures/cv/sample";

const req = (texto: string, extra: Partial<RequisitoIA> = {}): RequisitoIA => ({
  texto,
  tipo: "obligatorio",
  categoria: "experiencia",
  importancia: 5,
  explicito: true,
  terminos: [],
  cita: "",
  ...extra,
});

const leida = (requisitos: RequisitoIA[], extra: Partial<z.infer<typeof AnalysisIASchema>> = {}): z.infer<typeof AnalysisIASchema> => ({
  ...base,
  requisitos,
  elegibilidad: [],
  nivel_esperado: { nivel: "manager", alcance: "", reporta_a: "" },
  prioridades: [],
  ...extra,
});

describe("pesos de los requisitos", () => {
  it("suman exactamente 100 y respetan la importancia", () => {
    for (const imp of [[10, 5, 5], [7, 7, 7], [1, 2, 3, 4, 5, 6, 7], [9], [3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3]]) {
      const p = pesos(imp);
      expect(p.reduce((a, b) => a + b, 0)).toBe(100);
      for (let i = 1; i < imp.length; i++) if (imp[i] > imp[i - 1]) expect(p[i]).toBeGreaterThanOrEqual(p[i - 1]);
    }
    expect(pesos([10, 5, 5])).toEqual([50, 25, 25]);
    expect(pesos([])).toEqual([]);
  });

  it("acota importancias fuera de rango", () => {
    expect(pesos([0, 50, Number.NaN])).toEqual([6, 63, 31]);
  });
});

describe("normalizarAnalisis", () => {
  it("ids R1…Rn, pesos, sin repetidos y los permisos fuera del puntaje", () => {
    const a = normalizarAnalisis(
      leida([
        req("8+ años en growth marketing", { importancia: 9, terminos: ["growth marketing", "growth marketing", " "] }),
        req("8+ años en Growth Marketing"),
        req("Must be authorized to work in the US without sponsorship", { importancia: 10 }),
        req("Experiencia con SQL", { tipo: "deseable", importancia: 3 }),
      ]),
    );
    expect(a.requisitos?.map((r) => [r.id, r.texto, r.peso])).toEqual([
      ["R1", "8+ años en growth marketing", 75],
      ["R2", "Experiencia con SQL", 25],
    ]);
    expect(a.requisitos?.[0].terminos).toEqual(["growth marketing"]);
    expect(a.elegibilidad).toEqual([{ tipo: "otro", texto: "Must be authorized to work in the US without sponsorship", pais: "", obligatorio: true, cita: "" }]);
    expect(a.requisitos_clave).toEqual(["8+ años en growth marketing", "Experiencia con SQL"]);
  });

  it("no duplica una elegibilidad que la IA ya separó", () => {
    const a = normalizarAnalisis(
      leida([req("ITAR: must be a U.S. person")], {
        elegibilidad: [{ tipo: "ciudadania", texto: "ITAR: must be a U.S. person", pais: "US", obligatorio: true, cita: "" }],
      }),
    );
    expect(a.requisitos).toEqual([]);
    expect(a.elegibilidad).toHaveLength(1);
    expect(a.requisitos_clave).toEqual(base.requisitos_clave);
  });

  it("tolera una respuesta sin la lectura nueva", () => {
    const a = normalizarAnalisis({ puesto: "Head of Growth" } as z.infer<typeof AnalysisIASchema>);
    expect(a).toMatchObject({ puesto: "Head of Growth", requisitos: [], elegibilidad: [] });
  });
});
