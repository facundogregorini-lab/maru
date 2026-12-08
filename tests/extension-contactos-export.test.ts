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
  unirFichas(a: object | undefined, b: object | undefined): { contexto: Record<string, string>; contactos: { url: string; presentadores?: object[] }[] };
  partesCon(t: Card[]): string[];
  etapaOf(c: object): string;
  embudoOf(c: object): { id: string; label: string }[];
  totales(c: object[]): Record<string, number>;
  ESTADO_DE_ETAPA: Record<string, string>;
  elegirContactos(l: object[]): { url: string; recomendado?: boolean }[];
  bloqueosDe(v: object, datos: object | null): { tipo: string; estado: string; texto: string; cita: string }[];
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

describe("fichas en dos partes (0.8.2)", () => {
  const u = (s: string) => `https://www.linkedin.com/in/${s}/`;
  it("junta las partes, una persona una vez, y recalcula quién te puede presentar", () => {
    const decide = { contexto: { antiguedad: "Nueva", posts: "", caminos: "c1", orden_notas: "Primero Lía" }, contactos: [{ url: u("lia") }, { url: u("rita") }], promptVersion: "v" };
    const referidos = { contexto: { antiguedad: "", posts: "Post", caminos: "Por Ana", orden_notas: "" }, contactos: [{ url: u("ana"), nombre: "Ana", conoce: [{ url: u("lia"), nombre: "Lía" }] }, { url: u("rita") }] };
    const out = X.unirFichas(decide, referidos);
    expect(out.contactos.map((c) => c.url)).toEqual([u("lia"), u("rita"), u("ana")]);
    expect(out.contactos[0].presentadores).toEqual([{ nombre: "Ana", url: u("ana") }]);
    expect(out.contexto).toEqual({ antiguedad: "Nueva", posts: "Post", caminos: "Por Ana", orden_notas: "Primero Lía" });
    expect(X.unirFichas(undefined, referidos).contactos).toHaveLength(2);
  });
  it("sólo pide las partes que tienen tarjetas", () => {
    const head = { url: "a", busqueda: "liderazgo", texto: "Ana Paz · 2.º · Head of Marketing at ARQ" };
    expect(X.partesCon([head])).toEqual(["decide"]);
    expect(X.partesCon([head, { url: "b", busqueda: "contacto_lider" }])).toEqual(["decide", "referidos"]);
    expect(X.partesCon([{ url: "r", busqueda: "recruiting", texto: "Kelsey · 2.º · Recruitment Lead" }])).toEqual(["decide"]);
  });
  it("0.8.7: también pide referidos por un par que salió de liderazgo o por alguien con muchos contactos en común", () => {
    expect(X.partesCon([{ url: "a", busqueda: "liderazgo", texto: "Dario B. · 2.º · Growth Lead at ARQ" }])).toEqual(["decide", "referidos"]);
    expect(X.partesCon([{ url: "a", busqueda: "liderazgo", texto: "Paulo P. · 2.º · Head of Growth · Javier, Tomás y 28 contactos más en común" }])).toEqual(["decide", "referidos"]);
    // Un fundador que salió de la búsqueda del equipo también es de «quién decide».
    expect(X.partesCon([{ url: "a", busqueda: "equipo", texto: "Fernando T. · 2.º · Co-founder & CEO at ARQ" }])).toEqual(["decide", "referidos"]);
  });
});

describe("embudo por contacto (0.8.2)", () => {
  it("invitación pendiente → enviada → mensaje; a tus contactos, sólo el mensaje", () => {
    expect(X.embudoOf({ grado: "2" }).map((e) => e.label)).toEqual(["Invitación pendiente", "Invitación enviada", "Mensaje enviado"]);
    expect(X.embudoOf({ grado: "1" }).map((e) => e.label)).toEqual(["Mensaje pendiente", "Mensaje enviado"]);
    expect(X.etapaOf({ estado: "preparada" })).toBe("pendiente");
    expect(X.etapaOf({ estado: "invitado" })).toBe("enviada");
    expect(X.etapaOf({ estado: "conectado", grado: "1" })).toBe("pendiente");
    expect(X.etapaOf({ estado: "mensaje" })).toBe("mensaje");
    expect(X.ESTADO_DE_ETAPA).toEqual({ pendiente: "sugerido", enviada: "invitado", mensaje: "mensaje" });
  });
  it("cuenta cada etapa y los descartados no se copian", () => {
    const contactos = [
      { ...ficha("Ana"), estado: "sugerido" },
      { ...ficha("Beto"), estado: "invitado" },
      { ...ficha("Caro"), estado: "descartado", descarte: { motivo: "Ya no trabaja ahí" } },
    ];
    expect(X.totales(contactos)).toEqual({ pendiente: 1, enviada: 1, mensaje: 0, descartado: 1 });
    const md = X.toMarkdown({ puesto: "Growth", empresa: "Acme", contactos });
    expect(md).toContain("Seguimiento: Invitación enviada");
    expect(md).not.toContain("Caro");
  });
});

describe("pocos y buenos, y requisitos que dejan afuera (0.8.6)", () => {
  const f = (slug: string, grupo: string, puntaje: number, extra: object = {}) => ({ url: `https://www.linkedin.com/in/${slug}/`, nombre: slug, grupo, puntaje, verificado: true, ...extra });
  it("al juntar las partes deja las 6 mejores por puntaje, con tope por pestaña, y las no verificadas sólo si faltan", () => {
    const decide = { contactos: [f("hm", "decide", 90), f("l1", "decide", 80), f("l2", "decide", 70), f("l3", "decide", 65), f("r1", "recruiting", 60), f("r2", "recruiting", 50), f("r3", "recruiting", 45)] };
    const referidos = { contactos: [f("p1", "pares", 40), f("dudoso", "decide", 99, { verificado: false })] };
    const out = X.unirFichas(decide, referidos).contactos;
    expect(out.map((c) => c.url.split("/")[4])).toEqual(["hm", "l1", "l2", "r1", "r2", "p1"]);
    expect(out.map((c) => (c as { recomendado?: boolean }).recomendado)).toEqual([true, true, true, false, false, false]);
    const pocas = X.elegirContactos([f("a", "decide", 50), f("dudoso", "decide", 99, { verificado: false })]);
    expect(pocas.map((c) => c.url.split("/")[4])).toEqual(["dudoso", "a"]);
  });
  it("las fichas de un servidor anterior (sin puntaje) quedan todas", () => {
    const viejas = [{ url: "https://www.linkedin.com/in/a/", grupo: "decide" }, { url: "https://www.linkedin.com/in/b/", grupo: "pares" }];
    expect(X.elegirContactos(viejas)).toHaveLength(2);
  });
  it("«Probable hiring manager» va en quién decide", () => {
    expect(X.rolLabel({ rol: "hiring_manager" })).toBe("Probable hiring manager");
    expect(X.grupoOf({ rol: "hiring_manager" })).toBe("decide");
  });
  it("avisa ITAR si según tus datos no sos ciudadano ni tenés permiso en EE. UU., o si no los cargaste", () => {
    const vacante = { pais_empresa: "Estados Unidos", requisitos: [{ tipo: "itar", pais: "US", texto: "applicant must be a U.S. citizen or lawful permanent resident" }] };
    const sin = X.bloqueosDe(vacante, { paises: { AR: { ciudadano: "si" } } });
    expect(sin).toEqual([expect.objectContaining({ tipo: "itar", estado: "sin_datos" })]);
    expect(sin[0].texto).toMatch(/ITAR.*No cargaste tu situación en EE\. UU\./);
    expect(X.bloqueosDe(vacante, { paises: { US: { ciudadano: "no", permiso: "no" } } })[0]).toMatchObject({ estado: "no_cumple", cita: "applicant must be a U.S. citizen or lawful permanent resident" });
    expect(X.bloqueosDe(vacante, { paises: { US: { ciudadano: "no", permiso: "si" } } })[0].estado).toBe("revisar");
    expect(X.bloqueosDe(vacante, { paises: { US: { ciudadano: "si" } } })).toEqual([]);
    expect(X.bloqueosDe({ requisitos: [] }, null)).toEqual([]);
  });
  it("sin sponsorship: avisa sólo si necesitás visa o no lo cargaste", () => {
    const vacante = { pais_empresa: "Estados Unidos", requisitos: [{ tipo: "sin_sponsorship", pais: "", texto: "We are unable to sponsor visas" }] };
    expect(X.bloqueosDe(vacante, { paises: { US: { sponsor: "si" } } })[0].estado).toBe("no_cumple");
    expect(X.bloqueosDe(vacante, { paises: { US: { sponsor: "no" } } })).toEqual([]);
  });
});
