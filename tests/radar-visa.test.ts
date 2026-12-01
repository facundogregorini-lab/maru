import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import type { MatchPrefs, MatchProfile } from "@/lib/match/types";
import { eligibilityFor } from "@/lib/radar/match/eligibility";
import { EMPTY_PREFS, evaluateForUser } from "@/lib/radar/match/engine";
import type { Evaluator, JobEval } from "@/lib/radar/match/llm";
import { geoFit } from "@/lib/radar/match/triage";
import { sponsorshipSignal, visaApplies } from "@/lib/radar/match/visa";
import { alertCandidates } from "@/lib/radar/notify";
import { radarRepos } from "@/lib/radar/repo";
import { detectedOpportunities, follow, updateTarget } from "@/lib/radar/service";
import { defaultSettings } from "@/lib/radar/settings";
import { applySnapshot } from "@/lib/radar/sources/ingest";
import type { RadarEligibilityPrefs, RadarSettings, SponsorshipInfo } from "@/lib/radar/types";
import { userId } from "@/lib/sync/server";

/** Visa tramitada por la empresa (pedido del dueño, 01/12/2026). Perfil y avisos ficticios. */

const PROFILE: MatchProfile = {
  headline: "Head of Growth",
  titles: ["Head of Growth", "Marketing Director", "Growth Manager"],
  skills: ["growth", "seo", "sql", "go-to-market", "marketing digital"],
  languages: [{ language: "inglés", level: "avanzado" }],
  yearsExperience: 12,
  location: "Buenos Aires",
  summary: "Lideré equipos de growth y GTM en startups B2B.",
  leadership: { teamSize: 8, evidence: ["equipo de 8"] },
};
const PREFS: MatchPrefs = { ...EMPTY_PREFS, rolesDeseados: ["Head of Growth", "Director de Marketing"], seniorities: ["manager", "director", "ejecutivo"] };
const elig = (over: Partial<RadarEligibilityPrefs> = {}): RadarEligibilityPrefs => ({ authorizedCountries: ["AR"], relocation: "a_conversar", remote: "cualquiera", minMonthlyUsd: null, homeCountry: "AR", ...over });
const settings = (over: Partial<RadarEligibilityPrefs> = {}): RadarSettings => ({ ...defaultSettings(), eligibility: elig(over) });
const sf = { title: "Head of Growth Marketing", location: "San Francisco, CA", remoteType: "presencial" as const };
const sponsor = (likelihood: SponsorshipInfo["likelihood"]): SponsorshipInfo => ({ likelihood, source: "manual", evidence: "", at: "2026-12-01T00:00:00Z" });

describe("detector de visa en el texto del aviso", () => {
  it.each([
    ["Visa sponsorship: We do sponsor visas! However, we aren't able to sponsor visas for every role.", "sponsorship_offered"],
    ["We offer visa sponsorship and relocation support for this role.", "sponsorship_offered"],
    ["Relocation assistance is available.", "sponsorship_offered"],
    ["Ofrecemos patrocinio de visa y paquete de reubicación.", "sponsorship_offered"],
    ["Brindamos apoyo con la visa para quienes se muden.", "sponsorship_offered"],
    ["We are unable to sponsor visas for this position.", "sponsorship_excluded"],
    ["Candidates must be authorized to work in the U.S. without sponsorship.", "sponsorship_excluded"],
    ["This role is not eligible for visa sponsorship.", "sponsorship_excluded"],
    ["No ofrecemos patrocinio de visa para este puesto.", "sponsorship_excluded"],
    ["Se requiere permiso de trabajo vigente, sin necesidad de patrocinio de visa.", "sponsorship_excluded"],
    ["To conform to U.S. Government space technology export regulations, including ITAR, applicant must be a U.S. person.", "us_person_required"],
    ["Must be able to obtain and maintain a Secret security clearance.", "us_person_required"],
    ["U.S. citizenship is required for this role.", "us_person_required"],
    ["Se requiere ciudadanía estadounidense.", "us_person_required"],
    ["Join our growth team in San Francisco. Hybrid, 3 days a week.", "unknown"],
  ])("%s → %s", (text, expected) => {
    expect(sponsorshipSignal(text).signal).toBe(expected);
  });

  it("devuelve la frase como evidencia y prioriza la exclusión dura", () => {
    const r = sponsorshipSignal("We sponsor visas for most roles. This position requires access to export-controlled data under ITAR. You must be a U.S. person.");
    expect(r.signal).toBe("us_person_required");
    expect(r.evidence).toMatch(/ITAR/);
  });
});

describe("a qué empresas aplica", () => {
  it("sólo con la preferencia, la prioridad y un país elegido", () => {
    expect(visaApplies({ visaSponsorship: "p1" }, "P1", ["US"])).toBe(true);
    expect(visaApplies({ visaSponsorship: "p1" }, "P2", ["US"])).toBe(false);
    expect(visaApplies({ visaSponsorship: "p1_p2" }, "P2", ["US"])).toBe(true);
    expect(visaApplies({ visaSponsorship: "p1" }, "P1", ["DE"])).toBe(false);
    expect(visaApplies({ visaSponsorship: "p1", visaCountries: ["DE"] }, "P1", ["DE"])).toBe(true);
    expect(visaApplies({ visaSponsorship: "no" }, "P1", ["US"])).toBe(false);
    expect(visaApplies({}, "P1", ["US"])).toBe(false);
  });
});

describe("elegibilidad con visa", () => {
  const ctx = (likelihood: SponsorshipInfo["likelihood"] = "desconocida") => ({ priority: "P1" as const, sponsorship: likelihood === "desconocida" ? null : sponsor(likelihood) });

  it("tramita visa: elegible y con la etiqueta", () => {
    const r = eligibilityFor(sf, "We do sponsor visas!", elig({ visaSponsorship: "p1" }), ctx());
    expect(r.status).toBe("eligible");
    expect(r.visa).toMatchObject({ status: "offered", evidence: "We do sponsor visas!" });
    expect(r.evidence[0]).toMatch(/Requiere visa \(la empresa la tramita\)/);
    expect(r.location.score).toBe(60);
  });

  it("no dice nada y la empresa suele tramitarla: elegible probable, con un poco menos en ubicación", () => {
    const r = eligibilityFor(sf, "Lead our growth team.", elig({ visaSponsorship: "p1" }), ctx("alta"));
    expect(r).toMatchObject({ status: "eligible", visa: { status: "probable" } });
    expect(r.location.score).toBe(50);
    expect(r.evidence[0]).toMatch(/Visa probable, confirmar/);
  });

  it("no dice nada y no sabemos de la empresa: a verificar, como hoy", () => {
    for (const l of ["media", "baja", "desconocida"] as const) {
      expect(eligibilityFor(sf, "Lead our growth team.", elig({ visaSponsorship: "p1" }), ctx(l))).toMatchObject({ status: "needs_verification", visa: { status: "unknown" } });
    }
  });

  it("no tramita visa o exige U.S. person: descartada con el motivo", () => {
    const no = eligibilityFor(sf, "We are unable to sponsor visas for this position.", elig({ visaSponsorship: "p1" }), ctx("alta"));
    expect(no).toMatchObject({ status: "blocked", visa: { status: "excluded" } });
    expect(no.evidence[0]).toMatch(/no tramita visa/);
    const itar = eligibilityFor(sf, "Applicant must be a U.S. person as defined by ITAR.", elig({ visaSponsorship: "p1" }), ctx("alta"));
    expect(itar).toMatchObject({ status: "blocked", visa: { status: "us_person" } });
  });

  it("con la preferencia en No (o una empresa P2 con «sólo P1») no cambia nada", () => {
    const before = eligibilityFor(sf, "We do sponsor visas!", elig(), undefined);
    expect(eligibilityFor(sf, "We do sponsor visas!", elig({ visaSponsorship: "no" }), ctx("alta"))).toEqual(before);
    expect(eligibilityFor(sf, "We do sponsor visas!", elig({ visaSponsorship: "p1" }), { priority: "P2", sponsorship: null })).toEqual(before);
    expect(before.status).toBe("needs_verification");
    expect(before.visa).toBeUndefined();
  });

  it("si ya declaró permiso en el país, la visa no se mira", () => {
    const r = eligibilityFor(sf, "We are unable to sponsor visas.", elig({ visaSponsorship: "p1", authorizedCountries: ["AR", "US"], relocation: "si" }), ctx());
    expect(r.status).toBe("eligible");
    expect(r.visa).toBeUndefined();
  });

  it("el primer corte manda a leer el aviso sólo a las empresas que entran", () => {
    const job = { title: "Head of Growth", location: "San Francisco, CA", remoteType: "presencial" as const };
    expect(geoFit(job, { settings: settings({ visaSponsorship: "p1" }), homeCountry: "AR" }, "P1")).toMatchObject({ tier: "a_verificar", code: "visa" });
    expect(geoFit(job, { settings: settings({ visaSponsorship: "p1" }), homeCountry: "AR" }, "P2")).toMatchObject({ tier: "descartada", code: "ubicacion" });
    expect(geoFit(job, { settings: settings(), homeCountry: "AR" }, "P1")).toMatchObject({ tier: "descartada", code: "ubicacion" });
  });
});

/* ---------- De punta a punta ---------- */

const EMAIL = "visa@example.com";

async function seed(uid: string, name: string, slug: string, jobs: { id: string; title: string; desc: string }[]) {
  const v = await follow(uid, { create: { name, careersUrl: `https://job-boards.greenhouse.io/${slug}` }, priority: "P1" });
  const src = v.sources[0];
  const res = applySnapshot(null, { jobs: jobs.map((j) => ({ externalId: j.id, title: j.title, url: `https://boards.greenhouse.io/${slug}/jobs/${j.id}`, location: "San Francisco, CA", remoteType: "presencial" as const, department: "Marketing", publishedAt: null, description: j.desc })), complete: true, received: jobs.length }, { sourceId: src.id, companyId: v.company.id, now: new Date() });
  await radarRepos().jobs.writeIndex(res.doc);
  await radarRepos().jobs.writeDescriptions(res.changedDescriptions);
  return { companyId: v.company.id, jobIds: Object.keys(res.doc.jobs) };
}

const evaluator = (score = 88): Evaluator =>
  (async (_p: string, jobs: { id: string }[]): Promise<JobEval[]> =>
    jobs.map((j) => ({
      id: j.id, competencias: { puntaje: score, evidencia: ["Lideró growth B2B"] }, nivel: { puntaje: 90, evidencia: ["Head"] }, salarioPublicado: null,
      excluyentes: [], fortalezas: ["Growth B2B"], brechas: [], desconocidos: [], razonPrincipal: "Lideraste growth B2B.", barreraPrincipal: "", siguientePaso: "Postulate.",
    }))) as unknown as Evaluator;

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
  vi.stubEnv("RADAR_ALLOWLIST", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("visa de punta a punta", () => {
  it("con «Sí, sólo P1»: Anthropic (tramita visa) queda puntuada y con la etiqueta; SpaceX (ITAR) descartada con el motivo", async () => {
    const uid = userId(EMAIL);
    const a = await seed(uid, "Anthropic", "anthropic", [{ id: "1", title: "Head of Growth Marketing", desc: "Lead growth marketing. Visa sponsorship: We do sponsor visas!" }]);
    const x = await seed(uid, "SpaceX", "spacex", [{ id: "2", title: "Head of Growth Marketing, Starlink", desc: "Lead growth. To conform to U.S. Government export regulations, including ITAR, applicant must be a U.S. person." }]);
    const s = settings({ visaSponsorship: "p1" });
    await radarRepos().settings.write(uid, s);

    const r = await evaluateForUser(uid, { profile: PROFILE, prefs: PREFS }, s, { evaluator: evaluator(), titleClassifier: null, dailyLimit: 999 });
    expect(r.ia).toBe(1);
    const [docA, docX] = await radarRepos().matches.readMany(uid, [a.companyId, x.companyId]);
    const ma = docA!.items[a.jobIds[0]];
    expect(ma).toMatchObject({ eligibility: "eligible", visa: { status: "offered" } });
    expect(ma.score).toBeGreaterThan(60);
    const mx = docX!.items[x.jobIds[0]];
    expect(mx).toMatchObject({ eligibility: "blocked", visa: { status: "us_person" } });

    const o = await detectedOpportunities(uid, { profile: PROFILE, prefs: PREFS });
    const ja = o.jobs.find((j) => j.id === a.jobIds[0])!;
    const jx = o.jobs.find((j) => j.id === x.jobIds[0])!;
    expect(ja.triage).toMatchObject({ tier: "relevante", reason: "Requiere visa (la empresa la tramita)" });
    expect(jx.triage).toMatchObject({ tier: "descartada", code: "visa" });
    expect(jx.triage!.reason).toMatch(/U\.S\. person/);

    // Alerta inmediata de P1: entra la elegible con visa (sobre el umbral); la de ITAR no.
    const alerts = alertCandidates(o.jobs, { ...s, enabled: true, instantAlerts: { enabled: true, threshold: 60 } });
    expect(alerts.map((j) => j.id)).toEqual([a.jobIds[0]]);
  });

  it("la empresa no dice nada: con probabilidad alta en la ficha pasa a «Visa probable»", async () => {
    const uid = userId(EMAIL);
    const o = await seed(uid, "OpenAI", "openai", [{ id: "3", title: "Head of Growth Marketing", desc: "Lead growth marketing for ChatGPT." }]);
    const s = settings({ visaSponsorship: "p1" });
    await radarRepos().settings.write(uid, s);
    await evaluateForUser(uid, { profile: PROFILE, prefs: PREFS }, s, { evaluator: evaluator(), titleClassifier: null, dailyLimit: 999 });
    let [doc] = await radarRepos().matches.readMany(uid, [o.companyId]);
    expect(doc!.items[o.jobIds[0]]).toMatchObject({ eligibility: "needs_verification", score: null, visa: { status: "unknown" } });

    await updateTarget(uid, o.companyId, { sponsorship: { likelihood: "alta", evidence: "Contrata con visa H-1B" } });
    await evaluateForUser(uid, { profile: PROFILE, prefs: PREFS }, s, { evaluator: evaluator(), titleClassifier: null, dailyLimit: 999 });
    [doc] = await radarRepos().matches.readMany(uid, [o.companyId]);
    const m = doc!.items[o.jobIds[0]];
    expect(m).toMatchObject({ eligibility: "eligible", visa: { status: "probable" } });
    expect(m.score).not.toBeNull();
    expect(m.visa!.evidence).toMatch(/H-1B/);
  });

  it("con la preferencia en No, nada cambia: queda a verificar sin puntaje ni IA", async () => {
    const uid = userId(EMAIL);
    const a = await seed(uid, "Anthropic", "anthropic", [{ id: "1", title: "Head of Growth Marketing", desc: "Visa sponsorship: We do sponsor visas!" }]);
    const s = settings({ relocation: "si" });
    await radarRepos().settings.write(uid, s);
    const r = await evaluateForUser(uid, { profile: PROFILE, prefs: PREFS }, s, { evaluator: evaluator(), titleClassifier: null, dailyLimit: 999 });
    expect(r.ia).toBe(0);
    const o = await detectedOpportunities(uid, { profile: PROFILE, prefs: PREFS });
    expect(o.jobs[0].triage).toMatchObject({ tier: "a_verificar", code: "ubicacion" });
    expect(o.jobs[0].match).toBeNull();
    expect(a.jobIds).toHaveLength(1);
  });

  it("cambiar la preferencia a No deja desactualizado lo evaluado con visa (no alerta)", async () => {
    const uid = userId(EMAIL);
    await seed(uid, "Anthropic", "anthropic", [{ id: "1", title: "Head of Growth Marketing", desc: "We do sponsor visas!" }]);
    const s = settings({ visaSponsorship: "p1" });
    await radarRepos().settings.write(uid, s);
    await evaluateForUser(uid, { profile: PROFILE, prefs: PREFS }, s, { evaluator: evaluator(), titleClassifier: null, dailyLimit: 999 });
    const off = settings({ visaSponsorship: "no" });
    await radarRepos().settings.write(uid, off);
    const o = await detectedOpportunities(uid, { profile: PROFILE, prefs: PREFS });
    expect(o.jobs[0].match?.stale).toBe(true);
    expect(alertCandidates(o.jobs, { ...off, enabled: true, instantAlerts: { enabled: true, threshold: 60 } })).toEqual([]);
  });
});
