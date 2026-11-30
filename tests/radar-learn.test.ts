import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import { readFeedback } from "@/lib/radar/match/titles";
import { learnedPhrases, titleKey, triageJob, type TriageContext } from "@/lib/radar/match/triage";
import { radarRepos } from "@/lib/radar/repo";
import { follow, learnFromDisposition, relevantCounts } from "@/lib/radar/service";
import { defaultSettings } from "@/lib/radar/settings";
import { applySnapshot } from "@/lib/radar/sources/ingest";
import { userId } from "@/lib/sync/server";
import type { MatchPrefs, MatchProfile } from "@/lib/match/types";
import type { JobOpening } from "@/lib/radar/types";

/** Paso 3 del primer corte: relevantes por empresa y aprender de lo que la persona descarta o rescata. */

const profile: MatchProfile = { headline: "Head of Growth", titles: ["Head of Growth", "Growth Marketing Manager", "Customer Growth Lead"], skills: [], languages: [], yearsExperience: 14, location: "", summary: "" };
const prefs = { rolesDeseados: ["Growth Lead"], seniorities: ["lead", "director"], carrera: "continuidad", evitar: [], ciudad: "Buenos Aires", pais: "Argentina", otrosLugares: [], autorizacion: [], modalidades: [], contratos: [], salario: null, indispensables: [], objetivo: "" } as unknown as MatchPrefs;
const uid = userId("facu@example.com");

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function seed(titles: string[]) {
  const v = await follow(uid, { create: { name: "Fever", careersUrl: "https://job-boards.greenhouse.io/feverup" }, priority: "P1" });
  const snap = titles.map((title, i) => ({ externalId: String(i + 1), title, url: `https://x/${i}`, location: "Buenos Aires", remoteType: "presencial" as const, department: "", publishedAt: null, description: "" }));
  const res = applySnapshot(null, { jobs: snap, complete: true, received: snap.length }, { sourceId: v.sources[0].id, companyId: v.company.id, now: new Date() });
  await radarRepos().jobs.writeIndex(res.doc);
  return { companyId: v.company.id, jobs: Object.values(res.doc.jobs) };
}

describe("aprender de lo que se descarta", () => {
  it("una frase repetida en 3 descartes baja las vacantes parecidas; lo rescatado no cuenta", () => {
    const fb = { [titleKey("Customer Success Manager")]: "no", [titleKey("Senior Customer Success Lead")]: "no", [titleKey("Customer Success Specialist")]: "no", [titleKey("Growth Lead")]: "encaja" } as const;
    expect(learnedPhrases(fb)).toEqual(["customer success"]);
    expect(learnedPhrases({ ...fb, [titleKey("Customer Success Director")]: "encaja" })).toEqual([]);
    const ctx: TriageContext = { profile, prefs, settings: defaultSettings(), homeCountry: "AR", feedback: { ...fb }, learned: learnedPhrases(fb) };
    const j = { id: "j", companyId: "c", title: "Customer Success Growth Lead", location: "Buenos Aires", remoteType: "presencial", department: "", publishedAt: null, firstSeenAt: "2026-11-20T00:00:00Z", status: "open" } as unknown as JobOpening;
    expect(triageJob(j, ctx, "P1")).toMatchObject({ tier: "otras", onTarget: false, reason: "Parecida a vacantes que descartaste («customer success»)" });
  });

  it("descartar marca el título «no», rescatar «encaja» y deshacer borra la marca", async () => {
    const { companyId, jobs } = await seed(["Growth Lead", "Growth Analyst"]);
    await learnFromDisposition(uid, companyId, jobs[0].id, "dismissed");
    await learnFromDisposition(uid, companyId, jobs[1].id, "kept");
    expect(await readFeedback(uid)).toEqual({ [titleKey("Growth Lead")]: "no", [titleKey("Growth Analyst")]: "encaja" });
    await learnFromDisposition(uid, companyId, jobs[0].id, null);
    expect(await readFeedback(uid)).toEqual({ [titleKey("Growth Analyst")]: "encaja" });
  });
});

describe("relevantes por empresa", () => {
  it("cuenta las que pasan el corte y descuenta las descartadas por título", async () => {
    const { companyId, jobs } = await seed(["Head of Growth", "Growth Marketing Lead", "Software Engineer", "Growth Lead"]);
    expect(await relevantCounts(uid, { profile, prefs })).toEqual({ [companyId]: 3 });
    await learnFromDisposition(uid, companyId, jobs.find((j) => j.title === "Growth Lead")!.id, "dismissed");
    expect(await relevantCounts(uid, { profile, prefs })).toEqual({ [companyId]: 2 });
    expect(await relevantCounts(uid, { profile: null, prefs: null })).toBeNull();
  });
});
