import { describe, expect, it } from "vitest";
import { matchForHandoff } from "@/lib/match/clientStore";
import type { ScoreBreakdown } from "@/lib/match/ranking";

const breakdown: ScoreBreakdown = {
  rol: { puntos: 34.4, max: 40, razon: "x" },
  seniority: { puntos: 20, max: 25, razon: "x" },
  requisitos: { puntos: 25, max: 20, razon: "x" },
  preferencias: { puntos: -2, max: 15, razon: "x" },
  tope: false,
  nivelAviso: "director",
  nivelCierto: true,
};

describe("match para la postulación", () => {
  it("pasa el puntaje y el desglose sin razones, acotado a cada máximo", () => {
    expect(matchForHandoff({ score: 72, breakdown })).toEqual({
      score: 72,
      parts: {
        rol: { puntos: 34, max: 40 },
        seniority: { puntos: 20, max: 25 },
        requisitos: { puntos: 20, max: 20 },
        preferencias: { puntos: 0, max: 15 },
      },
      // Sin datos de elegibilidad no se da por confirmada.
      elig: { status: "desconocida" },
    });
  });

  it("sin desglose no pasa nada", () => {
    expect(matchForHandoff({ score: 60 })).toBeUndefined();
  });
});
