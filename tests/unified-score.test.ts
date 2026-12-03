import { describe, expect, it } from "vitest";
import { fromMatch, fromRadar, unify } from "@/lib/unifiedScore";
import type { Criterion } from "@/lib/radar/types";

const part = (puntos: number, max: number) => ({ puntos, max });

describe("Puntaje único", () => {
  it("70 % perfil + 30 % lo que buscás", () => {
    // Nomadas: 85 de Match, preferencias completas, empresa que no sigue (P3 = 40): lo que buscás = 70.
    expect(fromMatch({ score: 85, breakdown: { preferencias: part(15, 15) } }, undefined)).toEqual({ score: 81, fit: 85, want: 70, priority: "P3" });
    // La misma búsqueda, si sigue la empresa como P1, sube sola.
    expect(fromMatch({ score: 85, breakdown: { preferencias: part(15, 15) } }, "P1").score).toBe(90);
  });

  it("sin preferencias para comparar, lo que buscás es la prioridad", () => {
    expect(unify(80, "P2", null)).toEqual({ score: 77, fit: 80, want: 70, priority: "P2" });
    expect(unify(80, null, null).want).toBe(50);
  });

  it("en el Radar usa experiencia y seniority como encaje, ubicación y salario como preferencias", () => {
    const c = (id: Criterion["id"], score: number | null, weight: number): Criterion => ({ id, known: score !== null, score, weight, evidence: [] });
    const breakdown = [c("experiencia", 90, 40), c("seniority", 80, 20), c("ubicacion", 100, 20), c("compensacion", null, 10), c("interes", 40, 10)];
    // Encaje = (90·40 + 80·20) / 60 = 87; preferencias = 100; P1 → lo que buscás 100.
    expect(fromRadar({ score: 85, breakdown }, "P1")).toEqual({ score: 91, fit: 87, want: 100, priority: "P1" });
    expect(fromRadar({ score: null, breakdown }, "P1")).toBeNull();
  });
});
