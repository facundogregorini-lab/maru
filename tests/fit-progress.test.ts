import { describe, expect, it } from "vitest";
import { fitProgress, type FitQuestion } from "@/lib/fitProgress";
import type { HandoffMatch } from "@/lib/match/clientStore";

const match: HandoffMatch = {
  score: 68,
  parts: { rol: { puntos: 34, max: 40 }, seniority: { puntos: 20, max: 25 }, requisitos: { puntos: 8, max: 20 }, preferencias: { puntos: 6, max: 15 } },
};
const brechas = ["ITAR", "Ubicación", "Sales enablement", "SQL", "Ad-tech"];
const preguntas: FitQuestion[] = [
  { id: "auth", brechas: [0], parte: "requisitos", opciones_que_no_suman: ["Necesito sponsor"] },
  { id: "reloc", brechas: [1], parte: "preferencias", opciones_que_no_suman: ["No"] },
  { id: "enable", brechas: [2], parte: "requisitos" },
  { id: "data", brechas: [3, 99], parte: "requisitos" },
];

describe("fitProgress", () => {
  it("sin respuestas queda en el match de la búsqueda y muestra hasta dónde puede llegar", () => {
    const f = fitProgress(match, brechas, preguntas, {});
    // Cubren 4 de 5 brechas: requisitos recupera round(12 × 0,8) = 10, preferencias round(9 × 0,8) = 7.
    expect(f.match).toEqual({ inicial: 68, actual: 68, posible: 85, suma: { requisitos: 0, preferencias: 0 } });
    expect([f.preguntas.auth.puntos, f.preguntas.enable.puntos, f.preguntas.data.puntos]).toEqual([4, 3, 3]);
    expect(f.preguntas.reloc.puntos).toBe(7);
    expect(f.brechas.map((b) => b.estado)).toEqual(["pendiente", "pendiente", "pendiente", "pendiente", "sin_pregunta"]);
    expect(f.brechas[2].pregunta).toBe(3);
  });

  it("una respuesta suma y cubre su brecha; la que dice que no cumple se declara y baja el máximo", () => {
    const f = fitProgress(match, brechas, preguntas, { enable: "Armé el playbook de ventas", auth: "necesito sponsor" });
    expect(f.match?.actual).toBe(71);
    expect(f.match?.posible).toBe(81);
    expect(f.brechas[2].estado).toBe("cubierta");
    expect(f.brechas[0].estado).toBe("declarada");
    expect(f.preguntas.auth.estado).toBe("declarada");
  });

  it("nunca pasa de 99", () => {
    const alto: HandoffMatch = { ...match, score: 97 };
    const f = fitProgress(alto, brechas, preguntas, { enable: "x", data: "y", reloc: "Sí" });
    expect(f.match?.actual).toBe(99);
  });

  it("sin match y con preguntas viejas (sin brechas) no inventa puntos", () => {
    const f = fitProgress(null, brechas, [{ id: "q1" }], { q1: "algo" });
    expect(f.match).toBeNull();
    expect(f.preguntas.q1).toEqual({ estado: "suma", parte: "requisitos", puntos: 0 });
    expect(f.brechas.every((b) => b.estado === "sin_pregunta")).toBe(true);
  });
});
