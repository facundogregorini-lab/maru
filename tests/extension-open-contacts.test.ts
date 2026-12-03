import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

/** background.js en un contexto aparte, con un chrome de mentira (sólo lo que usa al cargar y al abrir contactos). */
function loadBackground(contactSets: unknown[]) {
  const created: string[] = [];
  const listener = { addListener() {} };
  const chrome = {
    runtime: { id: "ext", onMessage: listener, onInstalled: listener, onStartup: listener, getManifest: () => ({}), getURL: (p: string) => `chrome-extension://ext/${p}` },
    tabs: { onRemoved: listener, create: async ({ url }: { url: string }) => void created.push(url) },
    permissions: { onAdded: listener, onRemoved: listener },
    commands: { onCommand: listener },
    storage: { local: { get: async () => ({ contactSets }) } },
  };
  const self: Record<string, unknown> = {};
  const ctx: Record<string, unknown> = { self, chrome, URL, console, crypto, setTimeout, clearTimeout };
  ctx.importScripts = (...files: string[]) => {
    for (const f of files) vm.runInContext(readFileSync(new URL(`../extension/${f}`, import.meta.url), "utf8"), ctx as vm.Context);
  };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(new URL("../extension/background.js", import.meta.url), "utf8"), ctx as vm.Context);
  return {
    find: self.findContactSet as (sets: unknown[], job: unknown) => { key: string } | null,
    classify: self.classifyFields as (fields: unknown[], opts?: unknown) => { total: number; groups: { title: string; count: number; items: string[]; you?: boolean }[] },
    created,
  };
}

const sets = [
  { key: "linkedin:4012", estado: "listo", page: { url: "https://www.linkedin.com/jobs/view/4012/" }, jobUrl: "https://job-boards.greenhouse.io/anthropic/jobs/5444778008", empresa: "Anthropic", puesto: "Marketing Manager, Tech Partnerships" },
  { key: "jobs.ashbyhq.com/openai/x", estado: "nuevo", page: { url: "https://jobs.ashbyhq.com/openai/x" } },
  { key: "linkedin:999", estado: "listo", page: { url: "https://www.linkedin.com/jobs/view/999/" }, postulacion: { empresa: "Humand", puesto: "Head of Marketing / CMO" } },
];

describe("«Contactar responsables» abre los contactos que la extensión ya buscó", () => {
  const { find } = loadBackground(sets);

  it("por el link del aviso de LinkedIn o el del ATS de la postulación", () => {
    expect(find(sets, { jobUrl: "https://www.linkedin.com/jobs/view/4012/?trk=x" })?.key).toBe("linkedin:4012");
    expect(find(sets, { jobUrl: "https://boards.greenhouse.io/anthropic/jobs/5444778008?gh_src=1" })?.key).toBe("linkedin:4012");
  });

  it("sin link que coincida, por empresa y puesto (sin importar mayúsculas ni tildes)", () => {
    expect(find(sets, { jobUrl: "https://humand.co/careers/cmo", company: "HUMAND", title: "Head of Marketing / CMO" })?.key).toBe("linkedin:999");
  });

  it("no abre un set que todavía no buscó (gastaría un uso) ni uno de otra vacante", () => {
    expect(find(sets, { jobUrl: "https://jobs.ashbyhq.com/openai/x" })).toBeNull();
    expect(find(sets, { jobUrl: "https://example.com/otra", company: "Anthropic", title: "Otro puesto" })).toBeNull();
  });
});

describe("vista previa del panel: qué completa Maru y de dónde sale (sin IA ni cupo)", () => {
  const { classify } = loadBackground([]);
  const fields = [
    { id: "f1", tipo: "texto", etiqueta: "Legal Name*" },
    { id: "f2", tipo: "email", etiqueta: "Email*" },
    { id: "f3", tipo: "texto", etiqueta: "LinkedIn Profile" },
    { id: "f4", tipo: "archivo", etiqueta: "Resume*" },
    { id: "f5", tipo: "texto_largo", etiqueta: "Why OpenAI?" },
    { id: "f6", tipo: "texto", etiqueta: "Expected compensation" },
    { id: "f7", tipo: "texto", etiqueta: "Earliest start date*" },
    { id: "f8", tipo: "opcion_unica", etiqueta: "Gender", opciones: ["Female", "Male", "Decline"] },
    { id: "f9", tipo: "casilla", etiqueta: "I agree to the privacy policy" },
  ];

  it("separa lo del CV, las respuestas, tus datos y lo que te toca a vos", () => {
    const out = classify(fields, { extras: "Pretensión salarial: USD 3.000 netos por mes", post: { respuestas: [{ pregunta: "Why OpenAI?", respuesta: "…" }] } });
    const by = Object.fromEntries(out.groups.map((g) => [g.title, g]));
    expect(by["De tu CV"].count).toBe(4);
    expect(by["Respuestas que armaste en Maru"].count).toBe(1);
    expect(by["Tus datos para formularios"].items).toEqual(["Pretensión salarial"]);
    expect(by["Te toca a vos"].count).toBe(3);
    expect(by["Te toca a vos"].items).toContain("Fecha de inicio (no está en tus datos)");
    expect(by["Te toca a vos"].items).toContain("Demografía y consentimientos: Maru no los toca (podés activarlos en Tus datos)");
    expect(out.total).toBe(6);
  });

  it("sin postulación armada en Maru, las respuestas las redacta Maru; un dato que falta en tus datos te toca a vos", () => {
    const out = classify(fields, { extras: "" });
    expect(out.groups.map((g) => g.title)).toContain("Respuestas que Maru redacta con tu CV");
    expect(out.groups.find((g) => g.title === "Te toca a vos")!.items).toContain("Pretensión salarial (no está en tus datos)");
    expect(out.total).toBe(5);
  });

  it("con igualdad de oportunidades activada, esas preguntas pasan a tus respuestas (el consentimiento sigue siendo tuyo)", () => {
    const out = classify(fields, { extras: "", datos: { eeo: { activo: true, genero: "hombre" } } });
    const by = Object.fromEntries(out.groups.map((g) => [g.title, g]));
    expect(by["Igualdad de oportunidades (tus respuestas)"].items).toEqual(["Género"]);
    expect(by["Te toca a vos"].items).toContain("Consentimientos y demografía sin opción conocida: Maru no los toca");
    expect(out.total).toBe(6);
  });
});
