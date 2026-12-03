import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const code = readFileSync(new URL("../extension/contactos-export.js", import.meta.url), "utf8");
type Card = { url: string; texto?: string; busqueda: string; conoce?: string[] };
type Api = {
  rolLabel(c: object): string;
  grupoOf(c: object): string;
  pestanaOf(c: object): string;
  toMarkdown(set: object): string;
  toJson(set: object): string;
  comunesASBuscar(t: Card[], comunes: Record<string, string>): { tipo: string; de: string; url: string }[];
  sumarComunes(t: Card[], nuevas: { url: string; texto: string }[], tipo: string, de: string, max?: number): Card[];
};
const sandbox: { self?: unknown; URL: typeof URL; MARU_CONTACTOS?: Api } = { URL };
sandbox.self = sandbox;
vm.runInNewContext(code, sandbox);
const X = sandbox.MARU_CONTACTOS!;

const ficha = (nombre: string, extra: object = {}) => ({
  url: `https://www.linkedin.com/in/${nombre.toLowerCase().replace(/ /g, "-")}/`,
  nombre,
  cargo: "Head of Global Partner Marketing",
  sede: "San Francisco",
  grado: "2",
  rol: "lider_area",
  confianza: "alta",
  senales: ["Head of Global Partner Marketing", "ex-Salesforce, 6 años"],
  trayectoria: "Viene de Salesforce; hoy lidera partner marketing global.",
  vinculo: "Las dos trabajaron con Salesforce.",
  contactos_en_comun: ["Ana Ruiz"],
  angulo: "El plan de co-marketing con Salesforce.",
  nota: "Hi Heidi — I applied to Marketing Manager, Tech Partnerships. Happy to share a 1-page plan.",
  mensaje: "Thanks for connecting, Heidi.",
  recomendado: true,
  estado: "sugerido",
  ...extra,
});

const set = {
  empresa: "Anthropic",
  puesto: "Marketing Manager, Tech Partnerships",
  page: { url: "https://job-boards.greenhouse.io/anthropic/jobs/5444778008", text: "texto largo de la vacante" },
  contexto: { antiguedad: "Sin fecha de publicación.", posts: "Heidi publicó que su equipo contrata.", caminos: "Ana Ruiz es contacto en común.", orden_notas: "Primero Heidi." },
  contactos: [ficha("Heidi Ejemplo"), ficha("Saqib M", { rol: "equipo", confianza: "baja", recomendado: false, contactos_en_comun: [] })],
  stats: { navegaciones: 17, busquedasPersonas: 4, busquedasPosts: 2, perfiles: 9 },
  promptVersion: "2026-12-03.1",
  at: Date.UTC(2026, 11, 3),
};

describe("copiar todo y exportar", () => {
  it("el markdown trae el contexto, las pestañas, notas y mensajes", () => {
    const md = X.toMarkdown(set);
    expect(md).toContain("# Contactos para Marketing Manager, Tech Partnerships en Anthropic");
    expect(md).toContain("## Contexto de la búsqueda");
    expect(md).toContain("**Caminos para que te presenten:** Ana Ruiz es contacto en común.");
    expect(md).toContain("## Quién decide");
    expect(md).toContain("#### 1. Heidi Ejemplo: Head of Global Partner Marketing");
    expect(md).toContain("Líder del área · confianza alta · 2.º grado");
    expect(md).toContain("Contactos en común: Ana Ruiz");
    expect(md).toContain("## Referidos internos");
    expect(md).toContain("### 4. Pares en el equipo del puesto");
    expect(md).toContain("#### 2. Saqib M");
    expect(md).toContain(`Nota de invitación (${set.contactos[0].nota.length} caracteres):`);
    expect(md).toContain("Mensaje para cuando acepte:\nThanks for connecting, Heidi.");
  });
  it("el JSON no lleva el texto de la vacante", () => {
    const json = JSON.parse(X.toJson(set));
    expect(json.vacante).toBe(set.page.url);
    expect(JSON.stringify(json)).not.toContain("texto largo de la vacante");
    expect(json.contactos[0].rolLabel).toBe("Líder del área");
    expect(json.linkedin.busquedasPersonas).toBe(4);
    expect(json.promptVersion).toBe("2026-12-03.1");
  });
  it("las búsquedas guardadas por la 0.5.x se siguen mostrando", () => {
    expect(X.rolLabel({ tipo: "hiring_manager" })).toBe("Probable jefe directo");
    expect(X.toMarkdown({ empresa: "Rebill", puesto: "Growth", contactos: [{ nombre: "Laura", cargo: "Head of Growth", tipo: "hiring_manager", motivo: "Lidera growth.", nota: "Hola", mensaje: "Gracias" }] })).toContain("Por qué: Lidera growth.");
  });
});

describe("referidos internos (0.8.1)", () => {
  const comunes = (slug: string) => `https://www.linkedin.com/search/results/people/?network=%5B%22F%22%5D&connectionOf=%5B%22${slug}%22%5D`;
  const t = (slug: string, busqueda: string) => ({ url: `https://www.linkedin.com/in/${slug}/`, busqueda });
  it("mira los contactos en común de los 2 primeros líderes y los 2 primeros recruiters que los tienen", () => {
    const tarjetas = [t("l1", "liderazgo"), t("l2", "liderazgo"), t("l3", "liderazgo"), t("r1", "recruiting_liderazgo"), t("r2", "recruiting"), t("r3", "recruiting"), t("e1", "equipo")];
    const links = Object.fromEntries(["l1", "l3", "r1", "r2", "r3", "e1"].map((s) => [`https://www.linkedin.com/in/${s}/`, comunes(s)]));
    links["https://www.linkedin.com/in/l2/"] = "https://evil.example/search/results/people/?connectionOf=x";
    const out = X.comunesASBuscar(tarjetas, links);
    expect(out.map((o) => [o.tipo, o.de.split("/")[4]])).toEqual([
      ["contacto_lider", "l1"],
      ["contacto_lider", "l3"],
      ["contacto_recruiting", "r1"],
      ["contacto_recruiting", "r2"],
    ]);
  });
  it("una persona queda en el grupo de más prioridad", () => {
    const base = [{ url: "https://www.linkedin.com/in/ana/", texto: "Ana · 1.er", busqueda: "primer_grado" }];
    let out = X.sumarComunes(base, [{ url: "https://www.linkedin.com/in/ana/", texto: "Ana · 1.er" }], "contacto_recruiting", "R");
    out = X.sumarComunes(out, [{ url: "https://www.linkedin.com/in/ana/", texto: "Ana · 1.er" }, { url: "https://www.linkedin.com/in/beto/", texto: "Beto · 1.er" }], "contacto_lider", "L");
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ busqueda: "contacto_lider", conoce: ["R", "L"] });
    expect(out[1]).toMatchObject({ busqueda: "contacto_lider", conoce: ["L"] });
    expect(X.sumarComunes([], [{ url: "a", texto: "a" }, { url: "b", texto: "b" }], "contacto_lider", "L", 1)).toHaveLength(1);
  });
  it("las fichas guardadas antes de la 0.8.1 caen en su pestaña por el rol", () => {
    expect(X.pestanaOf({ rol: "puede_referirte" })).toBe("referidos");
    expect(X.pestanaOf({ rol: "jefe_directo" })).toBe("decide");
    expect(X.pestanaOf({ tipo: "recruiter" })).toBe("recruiting");
    expect(X.grupoOf({ rol: "equipo" })).toBe("pares");
    expect(X.rolLabel({ rol: "puede_presentarte" })).toBe("Puede presentarte");
  });
});
