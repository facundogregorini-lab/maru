import { describe, expect, it } from "vitest";
import { companyKey, followedKeys, isFollowed, radarScore } from "@/lib/radar/fromMatch";

describe("Match dentro del Radar", () => {
  it("el puntaje usa la prioridad como interés por la empresa, con el peso de la persona", () => {
    // Peso por defecto del interés: 10. P3 vale 40 de interés.
    expect(radarScore(92, "P3", 10)).toBe(87);
    expect(radarScore(92, "P1", 10)).toBe(93);
    // Sin peso del interés, queda el puntaje de Match.
    expect(radarScore(80, "P3", 0)).toBe(80);
    expect(radarScore(80, "P3", 250)).toBe(40);
  });

  it("reconoce las empresas que ya sigue aunque cambie la forma de escribirlas", () => {
    expect(companyKey("Mercado Libre S.A.")).toBe("mercadolibre");
    expect(companyKey("Ualá")).toBe("uala");
    const keys = followedKeys([{ name: "Mercado Libre", aliases: ["MELI"] }, { name: "Ualá" }]);
    expect(isFollowed("MercadoLibre", keys)).toBe(true);
    expect(isFollowed("Mercado Libre, Inc.", keys)).toBe(true);
    expect(isFollowed("meli", keys)).toBe(true);
    expect(isFollowed("UALA", keys)).toBe(true);
    expect(isFollowed("Rappi", keys)).toBe(false);
    expect(isFollowed("", keys)).toBe(false);
  });
});
