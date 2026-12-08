import { describe, expect, it } from "vitest";
import { aniosInflados, cifrasSinRespaldo, construirEvidencia, extraerMetricas, mesDe, mesesUnion, mismaMetrica } from "@/lib/cv2/evidencia";
import type { Profile } from "@/lib/schemas";

const HOY = new Date(Date.UTC(2026, 11, 8));

type Exp = Partial<Profile["experiencia"][number]> & Pick<Profile["experiencia"][number], "empresa" | "cargo" | "inicio" | "fin">;
function perfil(exps: Exp[], extra: Partial<Profile> = {}): Profile {
  return {
    nombre: "Ana Pérez",
    titulo: "",
    ubicacion: "",
    email: "",
    telefono: "",
    linkedin_url: "",
    otros_links: [],
    resumen: "",
    aptitudes: [],
    educacion: [],
    idiomas: [],
    certificaciones: [],
    ...extra,
    experiencia: exps.map((e) => ({ ubicacion: "", descripcion: "", logros: [], fragmentos_incompletos: [], ...e })),
  };
}

describe("fechas y años", () => {
  it("lee MM/AAAA, AAAA y 'actual' sin inflar", () => {
    expect(mesDe("05/2021", "inicio", HOY)).toBe(2021 * 12 + 4);
    expect(mesDe("2019", "inicio", HOY)).toBe(2019 * 12 + 11);
    expect(mesDe("2019", "fin", HOY)).toBe(2019 * 12);
    expect(mesDe("actual", "fin", HOY)).toBe(2026 * 12 + 11);
    expect(mesDe("", "inicio", HOY)).toBeNull();
    expect(mesDe("13/2020", "inicio", HOY)).toBeNull();
  });

  it("une intervalos: los empleos superpuestos no suman dos veces", () => {
    expect(mesesUnion([[0, 11], [6, 17]])).toBe(18);
    expect(mesesUnion([[0, 11], [12, 23]])).toBe(24);
    expect(mesesUnion([[0, 11], [24, 35]])).toBe(24);
  });

  it("años de experiencia y de liderazgo con un trabajo en paralelo y una pausa", () => {
    const c = construirEvidencia(
      perfil([
        { empresa: "Rappi", cargo: "Head of Growth", inicio: "01/2022", fin: "12/2025", logros: ["Lideré un equipo de 12 personas"] },
        { empresa: "Consultora propia", cargo: "Advisor", inicio: "01/2023", fin: "12/2024" },
        { empresa: "—", cargo: "Career break", inicio: "01/2021", fin: "12/2021" },
        { empresa: "Globant", cargo: "Marketing Analyst", inicio: "01/2018", fin: "12/2020" },
      ]),
      { hoy: HOY },
    );
    expect(c.anios.experiencia).toBe(7);
    expect(c.anios.liderazgo).toBe(4);
    expect(c.experiencias[0].alcance.equipo).toBe(12);
  });

  it("detecta fechas faltantes, invertidas, futuras y cargos duplicados", () => {
    const c = construirEvidencia(
      perfil([
        { empresa: "A", cargo: "PM", inicio: "", fin: "actual" },
        { empresa: "B", cargo: "PM", inicio: "05/2022", fin: "01/2020" },
        { empresa: "C", cargo: "PM", inicio: "01/2027", fin: "actual" },
        { empresa: "D", cargo: "Analyst", inicio: "01/2019", fin: "12/2020" },
        { empresa: "D", cargo: "Analyst", inicio: "06/2020", fin: "12/2021" },
      ]),
      { hoy: HOY },
    );
    expect(c.conflictos.map((x) => x.tipo).sort()).toEqual(["cargo_repetido_superpuesto", "fecha_faltante", "fecha_futura", "fechas_invertidas"]);
  });
});

describe("métricas", () => {
  it("detecta moneda, porcentaje, multiplicador, personas, mercados y cantidades", () => {
    const m = extraerMetricas("Gestioné un presupuesto de US$2M en 4 países, crecí el revenue 35% y 3x los leads; equipo de 12; 50k usuarios.");
    expect(m.map((x) => [x.unidad, x.valor])).toEqual(
      expect.arrayContaining([
        ["moneda", 2e6],
        ["mercados", 4],
        ["porcentaje", 35],
        ["multiplicador", 3],
        ["personas", 12],
        ["cantidad", 50000],
      ]),
    );
    expect(m.find((x) => x.unidad === "moneda")?.moneda).toBe("USD");
  });

  it("no toma años ni números sin unidad", () => {
    expect(extraerMetricas("Entre 2019 y 2021 trabajé en 3 proyectos internos.")).toEqual([{ texto: "3 proyectos", valor: 3, unidad: "cantidad", moneda: "" }]);
  });

  it("reconoce la misma cifra escrita distinto", () => {
    const [a] = extraerMetricas("USD 1.5M");
    const [b] = extraerMetricas("US$1,500,000");
    expect(mismaMetrica(a, b)).toBe(true);
    const [eur] = extraerMetricas("€1.5M");
    expect(mismaMetrica(a, eur)).toBe(false);
  });
});

describe("evidencia y control de cifras", () => {
  const p = perfil(
    [
      { empresa: "Mercado Libre", cargo: "Growth Manager", inicio: "03/2021", fin: "actual", logros: ["Crecí los compradores nuevos 3x en 18 meses", "Bajé el CAC 25%"] },
      { empresa: "Fever", cargo: "Marketing Lead", inicio: "01/2018", fin: "02/2021", logros: ["Lancé la app en 6 países", "Llevé el revenue de US$1M a US$4M (dato aportado por la persona; completa: \"Llevé el revenue de a\")"] },
    ],
    { aptitudes: ["SQL", "Paid media"] },
  );
  const c = construirEvidencia(p, { fuente: "linkedin", hoy: HOY });

  it("asigna un id a cada afirmación y marca lo que confirmó la persona", () => {
    expect(c.evidencias.map((e) => e.id)).toEqual(["E1.c", "E1.1", "E1.2", "E2.c", "E2.1", "E2.2", "A1", "A2"]);
    const resp = c.evidencias.find((e) => e.id === "E2.2")!;
    expect(resp).toMatchObject({ fuente: "respuesta", estado: "confirmado", empresa: "Fever", texto: "Llevé el revenue de US$1M a US$4M" });
    expect(c.evidencias.find((e) => e.id === "E1.1")).toMatchObject({ fuente: "linkedin", estado: "reportado", empresa: "Mercado Libre" });
  });

  it("una cifra de Fever atribuida a Mercado Libre se detecta como de otra empresa", () => {
    expect(cifrasSinRespaldo("Expandí Mercado Libre a 6 países y bajé el CAC 25%", ["E1.2"], c)).toEqual([{ texto: "6 países", motivo: "otra_empresa" }]);
  });

  it("una cifra inventada no tiene respaldo; una bien citada pasa", () => {
    expect(cifrasSinRespaldo("Aumenté la retención 40%", ["E1.1", "E1.2"], c)).toEqual([{ texto: "40%", motivo: "no_esta" }]);
    expect(cifrasSinRespaldo("Triplicamos compradores nuevos (3x) con un CAC 25% menor", ["E1.1", "E1.2"], c)).toEqual([]);
  });

  it("el CV que armó Maru no cuenta como fuente verificada", () => {
    const viejo = construirEvidencia(p, { fuente: "cv_de_maru", hoy: HOY });
    expect(viejo.evidencias.find((e) => e.id === "E1.1")?.estado).toBe("inferido");
  });

  it("detecta años inflados en el resumen", () => {
    expect(c.anios.experiencia).toBe(9);
    expect(aniosInflados("Más de 9 años en growth", c)).toEqual([]);
    expect(aniosInflados("15+ years in growth marketing", c)).toEqual([{ texto: "15+ years", dice: 15, calculado: 9 }]);
    expect(aniosInflados("10 years of leadership", c)[0]).toMatchObject({ dice: 10 });
  });
});
