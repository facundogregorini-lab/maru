import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const code = readFileSync(new URL("../extension/contactos-export.js", import.meta.url), "utf8");
type Api = { rolLabel(c: object): string; toMarkdown(set: object): string; toJson(set: object): string };
const sandbox: { self?: unknown; MARU_CONTACTOS?: Api } = {};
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
  it("el markdown trae el contexto, recomendados, alternativos, notas y mensajes", () => {
    const md = X.toMarkdown(set);
    expect(md).toContain("# Contactos para Marketing Manager, Tech Partnerships en Anthropic");
    expect(md).toContain("## Contexto de la búsqueda");
    expect(md).toContain("**Caminos para que te presenten:** Ana Ruiz es contacto en común.");
    expect(md).toContain("## Recomendados");
    expect(md).toContain("### 1. Heidi Ejemplo: Head of Global Partner Marketing");
    expect(md).toContain("Líder del área · confianza alta · 2.º grado");
    expect(md).toContain("Contactos en común: Ana Ruiz");
    expect(md).toContain("## Alternativos");
    expect(md).toContain("### 2. Saqib M");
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
