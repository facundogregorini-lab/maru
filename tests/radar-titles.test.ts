import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import { classifyTitles, readVerdicts, titleTarget, type TitleClassifier } from "@/lib/radar/match/titles";
import { titleKey, triageJob, type TriageContext } from "@/lib/radar/match/triage";
import { defaultSettings } from "@/lib/radar/settings";
import type { MatchPrefs, MatchProfile } from "@/lib/match/types";
import type { JobOpening } from "@/lib/radar/types";

/** Paso 2 del primer corte: títulos clasificados con Haiku, con caché por persona, perfil y título. */

const profile: MatchProfile = { headline: "Head of Growth", titles: ["Head of Growth", "Growth Marketing Manager"], skills: [], languages: [], yearsExperience: 14, location: "", summary: "" };
const prefs = { rolesDeseados: ["Growth Marketing Lead"], seniorities: ["lead", "director"], carrera: "continuidad", evitar: [], ciudad: "", pais: "", otrosLugares: [], autorizacion: [], modalidades: [], contratos: [], salario: null, indispensables: [], objetivo: "" } as unknown as MatchPrefs;
const target = titleTarget(profile, prefs);

beforeEach(() => resetMemoryDb());

describe("clasificación de títulos", () => {
  it("clasifica sólo los que faltan, de a 100, y los guarda", async () => {
    const calls: number[] = [];
    const classifier: TitleClassifier = async (_t, titles) => {
      calls.push(titles.length);
      return titles.map((t) => (/growth|marketing/i.test(t) ? "encaja" : "no"));
    };
    const titles = [...Array.from({ length: 150 }, (_, i) => `Engineer ${i}`), "Lifecycle Marketing Lead", "Lifecycle Marketing Lead"];
    const r = await classifyTitles("u1", target, titles, { classifier });
    expect(calls.sort()).toEqual([100, 51]);
    expect(r).toMatchObject({ classified: 151, pending: 0 });
    expect((await readVerdicts("u1", target))[titleKey("lifecycle marketing lead")]).toBe("encaja");
    // Segunda vez: todo en caché, no llama a la IA.
    const again = await classifyTitles("u1", target, titles, { classifier });
    expect(calls).toHaveLength(2);
    expect(again.classified).toBe(0);
  });

  it("cambiar los puestos buscados usa otra caché", async () => {
    await classifyTitles("u1", target, ["Growth Lead"], { classifier: async (_t, ts) => ts.map(() => "encaja") });
    const other = titleTarget(profile, { ...prefs, rolesDeseados: ["Data Scientist"] });
    expect(await readVerdicts("u1", other)).toEqual({});
  });

  it("si la IA devuelve otra cantidad o falla, no guarda nada de esa tanda", async () => {
    const r1 = await classifyTitles("u1", target, ["A", "B"], { classifier: async () => ["encaja"] });
    expect(r1).toMatchObject({ classified: 0, pending: 2 });
    const r2 = await classifyTitles("u1", target, ["A"], { classifier: async () => { throw new Error("caída"); } });
    expect(r2.classified).toBe(0);
  });

  it("respeta el tope diario", async () => {
    const titles = Array.from({ length: 3200 }, (_, i) => `Title ${i}`);
    const r = await classifyTitles("u2", target, titles, { classifier: async (_t, ts) => ts.map(() => "no"), now: "2026-11-30T10:00:00Z" });
    expect(r.classified).toBe(3000);
    expect(r.pending).toBe(200);
  });
});

describe("el veredicto afina el corte", () => {
  const ctx = (verdicts: Record<string, "encaja" | "quizas" | "no">): TriageContext => ({ profile, prefs, settings: defaultSettings(), homeCountry: "AR", verdicts });
  const job = (title: string) => ({ id: "j", companyId: "c", title, location: "Buenos Aires", remoteType: "presencial", department: "", publishedAt: null, firstSeenAt: "2026-11-20T00:00:00Z", status: "open" }) as unknown as JobOpening;

  it("«encaja» rescata un título que las reglas veían de otra área y sube la relevancia", () => {
    const t = "Launch Producer, Business Marketing";
    const sin = triageJob(job(t), ctx({}), "P1");
    const con = triageJob(job(t), ctx({ [titleKey(t)]: "encaja" }), "P1");
    expect(con.onTarget).toBe(true);
    expect(con.tier).not.toBe("descartada");
    expect(con.relevance).toBeGreaterThan(sin.relevance);
  });

  it("«no» lo saca de las relevantes con el motivo, sin descartarlo", () => {
    const t = "Growth Partnerships Coordinator";
    expect(triageJob(job(t), ctx({ [titleKey(t)]: "no" }), "P1")).toMatchObject({ tier: "otras", onTarget: false, reason: "La IA lo ve lejos de los puestos que buscás" });
  });
});

describe("modelo", () => {
  it("la clasificación usa Haiku aunque la cuenta tenga plan", async () => {
    const parse = vi.fn(async () => ({ parsed_output: { v: ["encaja"] }, stop_reason: "end_turn" }));
    vi.doMock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { parse } }; } }));
    vi.resetModules();
    const { defaultTitleClassifier } = await import("@/lib/radar/match/titles");
    const { withPlanModel } = await import("@/lib/planModel");
    await withPlanModel(true, () => defaultTitleClassifier(target, ["Growth Lead"]));
    expect((parse.mock.calls[0] as unknown as [{ model: string }])[0].model).toBe("claude-haiku-5-5");
    vi.doUnmock("@anthropic-ai/sdk");
  });
});

describe("integración con la evaluación", () => {
  it("evaluateForUser clasifica títulos y lo que encaja llega al match con IA", async () => {
    const { follow } = await import("@/lib/radar/service");
    const { applySnapshot } = await import("@/lib/radar/sources/ingest");
    const { radarRepos } = await import("@/lib/radar/repo");
    const { evaluateForUser } = await import("@/lib/radar/match/engine");
    const { userId } = await import("@/lib/sync/server");
    vi.stubEnv("RADAR_ENABLED", "true");
    const uid = userId("facu@example.com");
    const v = await follow(uid, { create: { name: "OpenAI", careersUrl: "https://jobs.ashbyhq.com/openai" }, priority: "P1" });
    const mk = (id: string, title: string) => ({ externalId: id, title, url: `https://x/${id}`, location: "Buenos Aires", remoteType: "presencial" as const, department: "", publishedAt: null, description: "" });
    const snap = [mk("1", "Launch Producer, Business Marketing"), mk("2", "Research Scientist, Alignment")];
    const res = applySnapshot(null, { jobs: snap, complete: true, received: 2 }, { sourceId: v.sources[0].id, companyId: v.company.id, now: new Date() });
    await radarRepos().jobs.writeIndex(res.doc);
    await radarRepos().jobs.writeDescriptions(Object.fromEntries(Object.values(res.doc.jobs).map((j) => [j.id, "Rol de marketing."])));
    const sent: string[] = [];
    const r = await evaluateForUser(uid, { profile, prefs }, { ...defaultSettings(), eligibility: { ...defaultSettings().eligibility, homeCountry: "AR" } }, {
      titleClassifier: async (_t, ts) => ts.map((t) => (/marketing/i.test(t) ? "encaja" : "no")),
      evaluator: async (_p, jobs) => { sent.push(...jobs.map((j) => j.title)); return []; },
    });
    expect(r.titles.classified).toBeGreaterThan(0);
    expect(sent).toEqual(["Launch Producer, Business Marketing"]);
    vi.unstubAllEnvs();
  });
});
