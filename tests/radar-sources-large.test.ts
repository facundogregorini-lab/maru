import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import { discoverSource } from "@/lib/radar/enrich";
import { radarRepos } from "@/lib/radar/repo";
import { follow, listTargets, reviewNow } from "@/lib/radar/service";
import { ashby, fetchDescription, greenhouse, LIMITS, remoteTypeFrom, smartrecruiters, teamtailor, recruitee, personio } from "@/lib/radar/sources/adapters";
import { NetError, explainError, type FetchLike, type NetOptions } from "@/lib/radar/sources/net";
import { resolveSource } from "@/lib/radar/sources/resolve";
import { setRadarNet } from "@/lib/radar/sources/worker";
import type { CompanySource } from "@/lib/radar/types";
import { userId } from "@/lib/sync/server";

/**
 * Casos reales de producción (30/11/2026): OpenAI (Ashby, 874 avisos, 14,6 MB con descripciones), SpaceX (Greenhouse,
 * 2.938 avisos; 33,8 MB con content=true), Fever (front propio sobre Greenhouse EU, board «feverup», 596) y Anthropic.
 * Los boards grandes se arman a partir de avisos reales grabados (tests/fixtures/radar/ats), sin red.
 */

const FIX = path.join(__dirname, "fixtures/radar/ats");
const fx = (f: string) => JSON.parse(readFileSync(path.join(FIX, f), "utf8"));

type Route = (url: URL) => Response | Promise<Response>;
function fakeNet(routes: Record<string, Route>): NetOptions & { calls: string[] } {
  const calls: string[] = [];
  const keys = Object.keys(routes).sort((a, b) => b.length - a.length);
  const fetchImpl: FetchLike = async (raw) => {
    calls.push(raw);
    const k = keys.find((r) => raw === r || raw.startsWith(`${r}?`) || raw.startsWith(`${r}/`) || raw.startsWith(`${r}#`));
    return k ? routes[k](new URL(raw)) : new Response("not found", { status: 404 });
  };
  return { calls, fetchImpl, resolve: async () => ["93.184.216.34"], sleep: async () => {}, random: () => 0 };
}
const json = (x: unknown) => new Response(JSON.stringify(x), { headers: { "content-type": "application/json" } });
const html = (s: string) => new Response(s, { headers: { "content-type": "text/html" } });

/** Board de Ashby como el de OpenAI: 874 avisos con descripciones largas (≈ 14 MB). */
function openAiBoard(): string {
  const base = fx("ashby-openai.json").jobs as Record<string, unknown>[];
  const big = "x".repeat(15_000);
  const jobs = Array.from({ length: 874 }, (_, i) => ({ ...base[i % base.length], id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, jobUrl: `https://jobs.ashbyhq.com/openai/00000000-0000-4000-8000-${String(i).padStart(12, "0")}`, descriptionHtml: big, descriptionPlain: big }));
  return JSON.stringify({ apiVersion: "1", jobs });
}

/** Listado de Greenhouse como el de SpaceX: 2.938 avisos sin content (≈ 2,8 MB). */
function spacexList(): string {
  const base = fx("greenhouse-spacex.json").jobs as Record<string, unknown>[];
  const jobs = Array.from({ length: 2938 }, (_, i) => ({ ...base[i % base.length], id: 8_000_000_000 + i, absolute_url: `https://boards.greenhouse.io/spacex/jobs/${8_000_000_000 + i}?gh_jid=${8_000_000_000 + i}` }));
  return JSON.stringify({ jobs, meta: { total: 2938 } });
}

function feverList(): string {
  const base = fx("greenhouse-feverup.json").jobs as Record<string, unknown>[];
  const jobs = Array.from({ length: 596 }, (_, i) => ({ ...base[i % base.length], id: 5_000_000_000 + i, absolute_url: `https://job-boards.eu.greenhouse.io/feverup/jobs/${5_000_000_000 + i}` }));
  return JSON.stringify({ jobs, meta: { total: 596 } });
}

const src = (over: Partial<CompanySource>): CompanySource => ({ id: "s", companyId: "d:x.com", provider: "greenhouse", careersUrl: "https://x.com/careers", externalBoardId: "x", status: "pending", declaredStatus: "", lastAttemptAt: null, lastSuccessAt: null, nextDueAt: null, failureCount: 0, createdAt: "", ...over });

/** Toda la red real de los 4 casos, simulada con fixtures. */
function productionNet() {
  const openai = openAiBoard();
  const spacex = spacexList();
  const fever = feverList();
  const anthropic = JSON.stringify(fx("greenhouse-anthropic.json"));
  return fakeNet({
    // OpenAI: la home de careers no enlaza el ATS; /careers/search sí.
    "https://openai.com/robots.txt": () => new Response("", { status: 404 }),
    "https://openai.com": () => html("<title>OpenAI</title>"),
    "https://openai.com/careers": () => html("<html><title>Careers | OpenAI</title><body>Join us</body></html>"),
    "https://openai.com/careers/search": () => html('<script>self.__next_f.push([1,"{\\"url\\":\\"https://jobs.ashbyhq.com/openai/8fb1615c-34bf-47c4-a1d1-b7b2f836bbd3\\"}"])</script>'),
    "https://api.ashbyhq.com/posting-api/job-board/openai": () => new Response(openai),
    // SpaceX: Greenhouse grande. content=true daría 33,8 MB: si se pide, falla el test.
    "https://boards-api.greenhouse.io/v1/boards/spacex": () => json({ name: "SpaceX", content: "" }),
    "https://boards-api.greenhouse.io/v1/boards/spacex/jobs": (u) => (u.searchParams.get("content") ? new Response("demasiado", { status: 500 }) : new Response(spacex)),
    "https://boards-api.greenhouse.io/v1/boards/spacex/jobs/8643277002": () => json(fx("greenhouse-spacex-job.json")),
    "https://www.spacex.com/robots.txt": () => new Response("", { status: 404 }),
    "https://www.spacex.com/careers": () => html("<html><body><div id=root></div></body></html>"),
    // Fever: front propio sin señales en el HTML; board «feverup» en Greenhouse (EU), nombre «FeverUp».
    "https://careers.feverup.com/robots.txt": () => new Response("", { status: 404 }),
    "https://careers.feverup.com": () => html("<html><title>Careers at Fever</title><div id=app></div></html>"),
    "https://boards-api.greenhouse.io/v1/boards/feverup": () => json({ name: "FeverUp" }),
    "https://boards-api.greenhouse.io/v1/boards/feverup/jobs": () => new Response(fever),
    // Anthropic: sigue andando.
    "https://boards-api.greenhouse.io/v1/boards/anthropic": () => json({ name: "Anthropic" }),
    "https://boards-api.greenhouse.io/v1/boards/anthropic/jobs": () => new Response(anthropic),
  });
}

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  setRadarNet({});
});

describe("boards grandes", () => {
  it("Ashby como OpenAI: 874 avisos (~14 MB) se leen y se descartan las descripciones al parsear", async () => {
    const board = openAiBoard();
    expect(board.length).toBeGreaterThan(10 * 1024 * 1024);
    const net = fakeNet({ "https://api.ashbyhq.com/posting-api/job-board/openai": () => new Response(board) });
    const s = await ashby(src({ provider: "ashby", externalBoardId: "openai" }), net);
    expect(s).toMatchObject({ complete: true, received: 874 });
    expect(s.jobs).toHaveLength(874);
    expect(s.jobs.every((j) => j.description === "")).toBe(true);
    expect(s.jobs[0]).toMatchObject({ title: expect.any(String), location: "San Francisco", remoteType: "hibrido" });
  });

  it("Greenhouse como SpaceX: el listado se pide SIEMPRE sin content=true (2.938 avisos)", async () => {
    const net = productionNet();
    const s = await greenhouse(src({ externalBoardId: "spacex" }), net);
    expect(s).toMatchObject({ complete: true, received: 2938 });
    expect(net.calls.every((c) => !c.includes("content=true"))).toBe(true);
  });

  it("límites por proveedor, no uno global chico", () => {
    expect(LIMITS.ashby.maxBytes).toBeGreaterThan(20 * 1024 * 1024);
    expect(LIMITS.greenhouse.maxBytes).toBeGreaterThan(10 * 1024 * 1024);
    expect(LIMITS.detail.maxBytes).toBeLessThan(LIMITS.greenhouse.maxBytes);
  });

  it("si igual se pasa, el mensaje dice qué pasó y qué hacer", () => {
    const msg = explainError(new NetError("Respuesta demasiado grande", "too_large"), { provider: "ashby", board: "openai" });
    expect(msg).toMatch(/Ashby \(«openai»\).*más datos de los que Radar puede leer/);
    expect(msg).not.toMatch(/^Respuesta demasiado grande$/);
    expect(explainError(new NetError("x", "timeout"), { provider: "greenhouse", board: "spacex" })).toMatch(/tardó demasiado.*Revisar ahora/);
    expect(explainError(new NetError("HTTP 404", "http", 404), { provider: "lever", board: "acme" })).toMatch(/no existe.*Reintentar verificación/);
  });
});

describe("descripción bajo demanda", () => {
  it("Greenhouse por /jobs/{id}; Ashby del JSON-LD de la página del aviso", async () => {
    const net = fakeNet({
      "https://boards-api.greenhouse.io/v1/boards/spacex/jobs/8643277002": () => json(fx("greenhouse-spacex-job.json")),
      "https://jobs.ashbyhq.com/robots.txt": () => new Response("", { status: 404 }),
      "https://jobs.ashbyhq.com/openai/abc": () => html('<script type="application/ld+json">{"@type":"JobPosting","title":"TPM","description":"<p>Lead compute programs.</p>"}</script>'),
    });
    expect((await fetchDescription({ provider: "greenhouse", externalBoardId: "spacex" }, { externalId: "8643277002", url: "" }, net)).length).toBeGreaterThan(50);
    expect(await fetchDescription({ provider: "ashby", externalBoardId: "openai" }, { externalId: "abc", url: "https://jobs.ashbyhq.com/openai/abc" }, net)).toBe("Lead compute programs.");
    expect(await fetchDescription({ provider: "ashby", externalBoardId: "openai" }, { externalId: "zzz", url: "https://jobs.ashbyhq.com/openai/zzz" }, net)).toBe("");
  });
});

describe("modalidad consistente", () => {
  it.each([
    [{ location: "Remote-Friendly, United States", workplaceType: "OnSite" }, "remoto"],
    [{ location: "US - Remote", workplaceType: "Remote", isRemote: true }, "remoto"],
    [{ location: "San Francisco", workplaceType: "Hybrid", isRemote: true }, "hibrido"],
    [{ location: "San Francisco", workplaceType: null, isRemote: null }, "desconocido"],
    [{ location: "Madrid", workplaceType: "OnSite", isRemote: false }, "presencial"],
    [{ location: "Buenos Aires (Hybrid)", isRemote: true }, "hibrido"],
    [{ location: "Austin, TX", isRemote: false }, "presencial"],
  ] as const)("%j → %s", (input, expected) => {
    expect(remoteTypeFrom(input)).toBe(expected);
  });
});

describe("otros ATS", () => {
  it("SmartRecruiters, Teamtailor (dominio propio), Recruitee y Personio", async () => {
    const net = fakeNet({
      "https://api.smartrecruiters.com/v1/companies/acme/postings": () => json({ totalFound: 1, content: [{ id: "1", name: "Growth Lead", releasedDate: "2026-11-20T00:00:00Z", location: { city: "Madrid", country: "es", remote: true } }] }),
      "https://careers.humand.co/jobs.rss": () => new Response('<?xml version="1.0"?><rss xmlns:tt="https://teamtailor.com/locations"><channel><item><title>Head of Marketing</title><link>https://careers.humand.co/jobs/1-head</link><guid>1</guid><pubDate>Thu, 20 Nov 2026 10:00:00 +0000</pubDate><remote_status>fully</remote_status><tt:locations><tt:location><tt:city>Buenos Aires</tt:city></tt:location></tt:locations></item></channel></rss>', { headers: { "content-type": "application/rss+xml" } }),
      "https://acme.recruitee.com/api/offers": () => json({ offers: [{ id: 7, title: "PMM", careers_url: "https://acme.recruitee.com/o/pmm", location: "Lisbon", hybrid: true, published_at: "2026-11-01" }] }),
      "https://acme.jobs.personio.de/xml": () => new Response('<?xml version="1.0"?><workzag-jobs><position><id>9</id><name>Growth</name><office>Munich</office><department>Marketing</department><createdAt>2026-11-01T00:00:00+00:00</createdAt></position></workzag-jobs>'),
    });
    expect((await smartrecruiters(src({ provider: "smartrecruiters", externalBoardId: "acme" }), net)).jobs[0]).toMatchObject({ title: "Growth Lead", remoteType: "remoto", url: "https://jobs.smartrecruiters.com/acme/1" });
    expect((await teamtailor(src({ provider: "teamtailor", externalBoardId: "careers.humand.co" }), net)).jobs[0]).toMatchObject({ title: "Head of Marketing", location: "Buenos Aires" });
    expect((await recruitee(src({ provider: "recruitee", externalBoardId: "acme" }), net)).jobs[0]).toMatchObject({ title: "PMM", remoteType: "hibrido" });
    expect((await personio(src({ provider: "personio", externalBoardId: "acme" }), net)).jobs[0]).toMatchObject({ title: "Growth", location: "Munich", department: "Marketing" });
  });
});

describe("criterio de aceptación: OpenAI, SpaceX, Fever y Anthropic", () => {
  it("después de «Revisar ahora» quedan verificadas con sus vacantes activas", async () => {
    const net = productionNet();
    setRadarNet(net);
    const uid = userId("facu@example.com");
    // Como las cargó la persona: OpenAI sin link (sólo dominio), SpaceX y Fever con su página propia, Anthropic por nombre.
    const openai = await follow(uid, { create: { name: "OpenAI", domain: "openai.com" }, priority: "P1" });
    const spacex = await follow(uid, { create: { name: "SpaceX", careersUrl: "https://www.spacex.com/careers" }, priority: "P1" });
    const fever = await follow(uid, { create: { name: "Fever", careersUrl: "https://careers.feverup.com" }, priority: "P1" });
    const anthropic = await follow(uid, { create: { name: "anthropic" }, priority: "P1" });
    for (const v of [openai, spacex, fever, anthropic]) await reviewNow(uid, v.company.id);

    const items = (await listTargets(uid)).items;
    const by = (id: string) => items.find((x) => x.company.id === id)!;
    const summary = (id: string) => by(id).sources.map((s) => `${s.provider}:${s.externalBoardId}:${s.status}:${s.openJobs}`);
    expect(summary(openai.company.id)).toEqual(["ashby:openai:success:874"]);
    expect(summary(spacex.company.id)).toEqual(["greenhouse:spacex:success:2938"]);
    expect(summary(fever.company.id)).toEqual(["greenhouse:feverup:success:596"]);
    expect(summary(anthropic.company.id)).toEqual(["greenhouse:anthropic:success:3"]);
    // Áreas y región salen de las vacantes leídas.
    expect(by(spacex.company.id).company.suggestedAreas.length).toBeGreaterThan(0);
    expect(by(fever.company.id).company.region).not.toBe("");
    // Nunca se pidió el listado de Greenhouse con descripciones.
    expect(net.calls.some((c) => c.includes("content=true"))).toBe(false);
  });

  it("Fever y SpaceX: la resolución prueba los ATS antes de caer en revisión manual", async () => {
    const net = productionNet();
    expect(await resolveSource("https://careers.feverup.com", net, { companyName: "Fever" })).toMatchObject({ provider: "greenhouse", externalBoardId: "feverup", status: "pending" });
    expect(await resolveSource("https://www.spacex.com/careers", net, { companyName: "SpaceX" })).toMatchObject({ provider: "greenhouse", externalBoardId: "spacex", status: "pending" });
  });

  it("OpenAI: «Completar ficha» encuentra Ashby por el dominio aunque /careers no enlace el ATS", async () => {
    const net = productionNet();
    const found = await discoverSource({ id: "d:openai.com", name: "OpenAI", canonicalDomain: "openai.com" }, net);
    expect(found).toMatchObject({ provider: "ashby", externalBoardId: "openai", status: "pending" });
    // Y si el sondeo directo no anduviera, /careers/search también lo encuentra.
    expect(await resolveSource("https://openai.com/careers/search", net, { companyName: "Otra" })).toMatchObject({ provider: "ashby", externalBoardId: "openai" });
    expect((await radarRepos().sources.forCompanies(["d:openai.com"]))["d:openai.com"]).toEqual([]);
  });
});

describe("evaluación con descripciones bajo demanda y redacción neutra", () => {
  it("pide el texto sólo de las vacantes que van a la IA y lo guarda", async () => {
    const { evaluateForUser, EMPTY_PREFS } = await import("@/lib/radar/match/engine");
    const { defaultSettings } = await import("@/lib/radar/settings");
    const { applySnapshot } = await import("@/lib/radar/sources/ingest");
    const uid = userId("facu@example.com");
    const v = await follow(uid, { create: { name: "SpaceX", careersUrl: "https://job-boards.greenhouse.io/spacex" }, priority: "P1" });
    const s0 = v.sources[0];
    const res = applySnapshot(null, { jobs: [{ externalId: "8643277002", title: "Head of Growth", url: "https://boards.greenhouse.io/spacex/jobs/8643277002", location: "Remote", remoteType: "remoto", department: "", publishedAt: null, description: "" }, { externalId: "1", title: "Senior Backend Engineer", url: "https://x/1", location: "Remote", remoteType: "remoto", department: "", publishedAt: null, description: "" }], complete: true, received: 2 }, { sourceId: s0.id, companyId: v.company.id, now: new Date() });
    await radarRepos().jobs.writeIndex(res.doc);
    const net = fakeNet({ "https://boards-api.greenhouse.io/v1/boards/spacex/jobs/8643277002": () => json(fx("greenhouse-spacex-job.json")) });
    const seen: string[] = [];
    await evaluateForUser(uid, { profile: { headline: "Head of Growth", titles: ["Head of Growth"], skills: [], languages: [], yearsExperience: 10, location: "", summary: "" }, prefs: EMPTY_PREFS }, { ...defaultSettings(), eligibility: { authorizedCountries: ["AR"], relocation: "a_conversar", remote: "cualquiera", minMonthlyUsd: null, homeCountry: "AR" } }, {
      net,
      evaluator: async (_p, jobs) => {
        seen.push(...jobs.map((j) => j.description.slice(0, 20)));
        return [];
      },
    });
    // La de ingeniería no encaja (reglas): no se pide su texto.
    expect(net.calls.filter((c) => c.includes("/jobs/"))).toEqual(["https://boards-api.greenhouse.io/v1/boards/spacex/jobs/8643277002"]);
    expect(seen).toHaveLength(1);
    expect(seen[0].length).toBeGreaterThan(0);
    const id = Object.values(res.doc.jobs).find((j) => j.externalJobId === "8643277002")!.id;
    expect((await radarRepos().jobs.readDescription(id))?.length).toBeGreaterThan(50);
  });

  it("el prompt del match pide redactar sin marcas de género (y subió de versión)", async () => {
    const { SYSTEM, PROMPT_VERSION } = await import("@/lib/radar/match/llm");
    expect(SYSTEM).toMatch(/No sabés el género/);
    expect(SYSTEM).toMatch(/cofundaste/);
    expect(PROMPT_VERSION).toBeGreaterThanOrEqual(2);
  });
});
