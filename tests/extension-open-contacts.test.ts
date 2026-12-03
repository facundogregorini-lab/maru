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
  return { find: self.findContactSet as (sets: unknown[], job: unknown) => { key: string } | null, created };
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
