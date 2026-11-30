import { describe, expect, it } from "vitest";
import { geoFit, looksUS, titleSimilarity, triageAll, triageJob, type TriageContext } from "@/lib/radar/match/triage";
import { defaultSettings } from "@/lib/radar/settings";
import type { MatchPrefs, MatchProfile } from "@/lib/match/types";
import type { JobOpening, RadarSettings } from "@/lib/radar/types";

/** Primer corte con casos reales de los boards de OpenAI, SpaceX, Fever y Anthropic (30/11/2026). */

const profile: MatchProfile = { headline: "Head of Growth & Marketing", titles: ["Head of Growth", "Co-founder & Growth Lead", "Growth Marketing Manager"], skills: ["growth", "marketing", "seo", "crm"], languages: [{ language: "inglés", level: "avanzado" }], yearsExperience: 14, location: "Buenos Aires", summary: "", leadership: { teamSize: 70, evidence: [] } };
const prefs: MatchPrefs = { objetivo: "", rolesDeseados: ["Head of Growth", "Growth Marketing Lead", "Director de Marketing"], evitar: [], ciudad: "Buenos Aires", pais: "Argentina", otrosLugares: [], autorizacion: [], modalidades: [], seniorities: ["lead", "manager", "director"], contratos: [], salario: null, indispensables: [], carrera: "continuidad" } as unknown as MatchPrefs;
const settings = (patch: Partial<RadarSettings["eligibility"]> = {}): RadarSettings => ({ ...defaultSettings(), eligibility: { ...defaultSettings().eligibility, ...patch } });
const ctx = (s = settings(), home: string | null = "AR"): TriageContext => ({ profile, prefs, settings: s, homeCountry: home });

let seq = 0;
const job = (title: string, location: string, remoteType: JobOpening["remoteType"] = "desconocido", companyId = "c1"): JobOpening =>
  ({ id: `job_${++seq}`, companyId, sourceId: "s", externalJobId: String(seq), title, location, remoteType, department: "", url: "https://x", publishedAt: null, firstSeenAt: "2026-11-20T00:00:00Z", status: "open", contentHash: "" }) as unknown as JobOpening;

describe("ubicación y modalidad", () => {
  it("reconoce EE. UU. por estado, sigla o nombre", () => {
    for (const l of ["Remote - OH", "Memphis, TN", "US - Remote", "Remote, United States", "Community Lead, Texas", "Hawthorne, CA"]) expect(looksUS(l) || /united states/i.test(l)).toBe(true);
    expect(looksUS("Buenos Aires")).toBe(false);
    expect(looksUS("Join us in Madrid")).toBe(false);
  });

  it("presencial o híbrido fuera de donde vivís queda afuera (salvo que te mudes y puedas trabajar ahí)", () => {
    expect(geoFit(job("Growth Product Marketing Manager", "San Francisco", "hibrido"), ctx())).toMatchObject({ tier: "descartada", code: "ubicacion" });
    expect(geoFit(job("Supervisor", "Memphis, TN", "presencial"), ctx())).toMatchObject({ tier: "descartada" });
    expect(geoFit(job("Growth Strategy Manager", "Buenos Aires", "presencial"), ctx())).toMatchObject({ tier: "ok" });
    // «Based in Buenos Aires» en el título, aunque la ubicación diga otra ciudad (Fever).
    expect(geoFit(job("Growth Strategy Manager (Brazil Market)- Based in Buenos Aires", "Rio de Janeiro"), ctx())).toMatchObject({ tier: "ok" });
    expect(geoFit(job("Growth Lead", "San Francisco", "presencial"), ctx(settings({ relocation: "si", authorizedCountries: ["US"] })))).toMatchObject({ tier: "ok" });
    expect(geoFit(job("Growth Lead", "San Francisco", "presencial"), ctx(settings({ relocation: "si" })))).toMatchObject({ tier: "a_verificar" });
  });

  it("remoto restringido a otro país va a «a verificar»; remoto sin país o desde donde vivís pasa", () => {
    expect(geoFit(job("Starlink Growth Lead, Midwest", "Remote - OH", "remoto"), ctx())).toMatchObject({ tier: "a_verificar", code: "remoto_otro_pais" });
    expect(geoFit(job("Growth Lead", "Remote", "remoto"), ctx())).toMatchObject({ tier: "ok" });
    expect(geoFit(job("Growth Lead", "Remote - Argentina", "remoto"), ctx())).toMatchObject({ tier: "ok" });
  });

  it("sólo remoto descarta presencial; ciudad desconocida va a verificar; sin país de residencia no filtra", () => {
    expect(geoFit(job("Growth Lead", "Buenos Aires", "presencial"), ctx(settings({ remote: "solo_remoto" })))).toMatchObject({ tier: "descartada" });
    expect(geoFit(job("Event Manager", "Busan", "presencial"), ctx())).toMatchObject({ tier: "a_verificar" });
    expect(geoFit(job("Growth Lead", "San Francisco", "presencial"), ctx(settings(), null))).toMatchObject({ tier: "ok", known: false });
  });
});

describe("relevancia", () => {
  it("el título parecido a lo que busca puntúa alto", () => {
    expect(titleSimilarity("Growth Marketing Lead, LATAM", ["Growth Marketing Lead"])).toBeGreaterThan(0.8);
    expect(titleSimilarity("Software Engineer", ["Head of Growth"])).toBe(0);
  });

  it("descarta por área, nivel y avisos genéricos con su motivo", () => {
    expect(triageJob(job("Senior Software Engineer, Backend", "Buenos Aires"), ctx(), "P1")).toMatchObject({ tier: "descartada", code: "area" });
    expect(triageJob(job("Growth Marketing Intern", "Buenos Aires"), ctx(), "P1")).toMatchObject({ tier: "descartada", code: "nivel" });
    expect(triageJob(job("Unsolicited Application", "Remote", "remoto"), ctx(), "P1")).toMatchObject({ tier: "descartada", code: "generico" });
    expect(triageJob(job("Head of Growth", "Buenos Aires"), ctx(), "P1")).toMatchObject({ tier: "otras", onTarget: true });
  });

  it("de un board grande quedan como mucho 20 relevantes por empresa, las más parecidas primero", () => {
    const jobs = [
      ...Array.from({ length: 40 }, (_, i) => job(`Growth Marketing Manager ${i}`, "Buenos Aires", "presencial", "big")),
      job("Head of Growth", "Buenos Aires", "presencial", "big"),
      job("Growth Lead", "Remote", "remoto", "small"),
      job("Warehouse Associate", "Buenos Aires", "presencial", "small"),
    ];
    const { byId, summary } = triageAll(jobs, ctx(), () => "P1");
    const relBig = jobs.filter((j) => j.companyId === "big" && byId.get(j.id)!.tier === "relevante");
    expect(relBig).toHaveLength(20);
    expect(relBig.map((j) => j.title)).toContain("Head of Growth");
    expect(byId.get(jobs[41].id)!.tier).toBe("relevante");
    expect(byId.get(jobs[42].id)!.tier).not.toBe("relevante");
    expect(summary).toMatchObject({ open: 43, relevante: 21, otras: 21 });
  });

  it("lo que la persona rescata queda relevante aunque el corte lo deje afuera", () => {
    const j = job("Product Marketing Lead", "San Francisco", "hibrido");
    expect(triageAll([j], ctx(), () => "P1").byId.get(j.id)!.tier).toBe("descartada");
    expect(triageAll([j], ctx(), () => "P1", { kept: new Set([j.id]) }).byId.get(j.id)).toMatchObject({ tier: "relevante", reason: "La marcaste como de interés" });
  });

  it("5.000 vacantes se clasifican rápido", () => {
    const titles = ["Software Engineer", "Growth Marketing Manager", "Account Executive", "Data Scientist", "Head of Growth", "Recruiter"];
    const locs = ["San Francisco", "Remote - US", "Buenos Aires", "London", "Memphis, TN"];
    const jobs = Array.from({ length: 5000 }, (_, i) => job(titles[i % 6], locs[i % 5], i % 3 ? "presencial" : "remoto", `c${i % 10}`));
    const t0 = performance.now();
    triageAll(jobs, ctx(), () => "P2");
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe("el match con IA corre sólo sobre las relevantes", () => {
  it("evaluateForUser manda a la IA las relevantes y cuenta el resto como fuera del corte", async () => {
    const { resetMemoryDb } = await import("@/lib/db");
    resetMemoryDb();
    const { follow } = await import("@/lib/radar/service");
    const { applySnapshot } = await import("@/lib/radar/sources/ingest");
    const { radarRepos } = await import("@/lib/radar/repo");
    const { evaluateForUser } = await import("@/lib/radar/match/engine");
    const { userId } = await import("@/lib/sync/server");
    const uid = userId("facu@example.com");
    const v = await follow(uid, { create: { name: "Fever", careersUrl: "https://job-boards.greenhouse.io/feverup" }, priority: "P1" });
    const mk = (id: string, title: string, location: string, remoteType: JobOpening["remoteType"]) => ({ externalId: id, title, url: `https://x/${id}`, location, remoteType, department: "", publishedAt: null, description: "" });
    const snap = [mk("1", "Growth Strategy Manager", "Buenos Aires", "presencial"), mk("2", "Head of Growth", "Madrid", "presencial"), mk("3", "Software Engineer", "Buenos Aires", "presencial"), mk("4", "Growth Lead, US", "Remote - TX", "remoto")];
    const res = applySnapshot(null, { jobs: snap, complete: true, received: snap.length }, { sourceId: v.sources[0].id, companyId: v.company.id, now: new Date() });
    await radarRepos().jobs.writeIndex(res.doc);
    await radarRepos().jobs.writeDescriptions(Object.fromEntries(Object.values(res.doc.jobs).map((j) => [j.id, "Liderar growth con equipo a cargo."])));
    const sent: string[] = [];
    const r = await evaluateForUser(uid, { profile, prefs }, { ...settings({ homeCountry: "AR" }) }, { evaluator: async (_p, jobs) => { sent.push(...jobs.map((j) => j.title)); return []; } });
    expect(sent).toEqual(["Growth Strategy Manager"]);
    expect(r.triage).toMatchObject({ open: 4, relevante: 1, a_verificar: 1 });
    expect(r.outside).toBeGreaterThanOrEqual(1);
  });
});
