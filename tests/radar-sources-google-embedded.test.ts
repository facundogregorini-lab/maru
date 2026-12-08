import { describe, expect, it } from "vitest";
import { GOOGLE_CAREERS_RESULTS, embedded, embeddedJobsIn, fetchDescription, googleCareersDescription, googleCareersQuery, googlecareers, parseGoogleCareers, unescapeJsString } from "@/lib/radar/sources/adapters";
import { atsFromUrl, resolveSource } from "@/lib/radar/sources/resolve";
import type { FetchLike, NetOptions } from "@/lib/radar/sources/net";
import type { CompanySource } from "@/lib/radar/types";
import { applySnapshot, canonicalUrl } from "@/lib/radar/sources/ingest";
import { canonicalUrl as matchCanonicalUrl } from "@/lib/match/text";
import { openJobsLabel } from "@/components/radar/bits";
import type { TargetView } from "@/lib/radar/types";

/**
 * Casos reales del 08/12/2026: Google DeepMind dejó Greenhouse (board «deepmind» da 404) y publica en Google Careers;
 * DeepSeek publica en talent.deepseek.com, una página que se arma con JavaScript y trae las búsquedas en su código.
 */

function net(routes: Record<string, () => Response>): NetOptions & { calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const k = Object.keys(routes).sort((a, b) => b.length - a.length).find((r) => url === r || url.startsWith(`${r}?`) || url.startsWith(`${r}/`));
    return k ? routes[k]() : new Response("", { status: 404 });
  };
  return { fetchImpl, resolve: async () => ["93.184.216.34"], sleep: async () => {}, calls };
}
const page = (body: string, head = "") => () => new Response(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });
const text = (t: string) => () => new Response(t, { headers: { "content-type": "text/plain" } });

/* ---------- Google Careers ---------- */

const card = (id: string, slug: string, title: string, places: string[], more = "") => `
<li class="lLd3Je"><div><div class="Ln1EL"><div class="sMn82b">
  <div class="ObfsIf-oKdM2c"><h3 class="QJPWVe">${title}</h3></div>
  <div class="wVoYLb"><div class="op1BBf">
    <span class="RP7SMd"><i class="google-material-icons notranslate" aria-hidden="true">corporate_fare</i><span>DeepMind</span></span>
    <span class="pwO9Dc vo5qdf"><i class="google-material-icons notranslate" aria-hidden="true">place</i>${places.map((p, i) => `<span class="r0wTof">${i ? "; " : ""}${p}</span>`).join("")}${more}</span>
  </div></div>
  <div class="Xsxa1e"><h4>Minimum qualifications</h4><ul><li>Bachelor's degree in a technical field.</li></ul></div>
  <div class="VfPpkd-LgbsSe"><span>Learn more</span><a class="WpHeLc" href="jobs/results/${id}-${slug}?company=DeepMind&amp;sort_by=date" aria-label="Learn more about ${title}"></a></div>
</div></div><button aria-label="Share ${title}"><i class="google-material-icons">share</i></button></div></li>`;

const RESULTS = (total: number) =>
  page(
    `<main><div class="VfPpkd">Showing 1 to 2 of ${total} rows</div><ul class="spHGqe">
${card("117070313253937862", "research-engineer-cyber-gemini-deepmind", "Research Engineer, Cyber Gemini, DeepMind", ["New York, NY, USA", "Mountain View, CA, USA"], '<span class="BVHzed">; +2 more</span><span class="Z2gFhf">; +1 more</span>')}
${card("105510380859466438", "radiological-expert-deepmind", "Radiological Expert, DeepMind", ["London, UK"])}
</ul></main>`,
    '<base href="https://www.google.com/about/careers/applications/">',
  );

const GOOGLE_ROBOTS = text(["User-agent: *", "Disallow: /search", "Disallow: /about/careers/applications/jobs/results?page=", "Disallow: /about/careers/applications/jobs/results?*&page=", "Disallow: /about/careers/applications/candidate-prep"].join("\n"));

const gsrc = (board: string) => ({ id: "s", companyId: "c", provider: "googlecareers", careersUrl: "https://deepmind.google/careers/", externalBoardId: board }) as CompanySource;

describe("Google Careers (Google DeepMind)", () => {
  it("se queda sólo con los filtros de la búsqueda, ordenados (sin utm ni page)", () => {
    expect(googleCareersQuery("https://www.google.com/about/careers/applications/jobs/results?company=DeepMind&utm_source=deepmind&utm_medium=partner-site&src=Online/Google%20Website/deepmind")).toBe("company=DeepMind");
    expect(googleCareersQuery("https://www.google.com/about/careers/applications/jobs/results/?q=marketing&company=DeepMind&page=3")).toBe("company=DeepMind&q=marketing");
    expect(googleCareersQuery("https://careers.google.com/jobs/results?company=YouTube")).toBe("company=YouTube");
    // Sin empresa ni búsqueda sería todo Google; el detalle de un aviso no es una búsqueda.
    expect(googleCareersQuery("https://www.google.com/about/careers/applications/jobs/results?location=London")).toBeNull();
    expect(googleCareersQuery("https://www.google.com/about/careers/applications/jobs/results/117070313253937862-research-engineer?company=DeepMind")).toBeNull();
    expect(googleCareersQuery("https://evil.example/about/careers/applications/jobs/results?company=DeepMind")).toBeNull();
  });

  it("el link de Google Careers cuenta como ATS", () => {
    expect(atsFromUrl("https://www.google.com/about/careers/applications/jobs/results?company=DeepMind&utm_source=x")).toEqual({ provider: "googlecareers", boardId: "company=DeepMind" });
  });

  it("deepmind.google/careers se resuelve por su botón «View open roles»", async () => {
    const n = net({
      "https://deepmind.google/careers": page(
        "<h1>Careers</h1><p>Google DeepMind's open roles are transitioning to Google Careers.</p>" +
          '<a href="https://www.google.com/about/careers/applications/jobs/results?company=DeepMind&amp;utm_source=deepmind&amp;utm_medium=partner-site">View open roles</a>',
      ),
    });
    expect(await resolveSource("https://deepmind.google/careers/", n)).toMatchObject({ provider: "googlecareers", externalBoardId: "company=DeepMind", status: "pending" });
  });

  it("lee la primera página, ordenada por fecha, con títulos, ubicaciones y links limpios", async () => {
    const n = net({ "https://www.google.com/robots.txt": GOOGLE_ROBOTS, [GOOGLE_CAREERS_RESULTS]: RESULTS(142) });
    const r = await googlecareers(gsrc("company=DeepMind"), n);
    const asked = n.calls.find((u) => u.startsWith(GOOGLE_CAREERS_RESULTS))!;
    expect(new URL(asked).searchParams.get("sort_by")).toBe("date");
    expect(asked).not.toMatch(/page=/);
    expect(r.jobs.map((j) => [j.externalId, j.title, j.location, j.url])).toEqual([
      ["117070313253937862", "Research Engineer, Cyber Gemini, DeepMind", "New York, NY, USA; Mountain View, CA, USA", "https://www.google.com/about/careers/applications/jobs/results/117070313253937862-research-engineer-cyber-gemini-deepmind"],
      ["105510380859466438", "Radiological Expert, DeepMind", "London, UK", "https://www.google.com/about/careers/applications/jobs/results/105510380859466438-radiological-expert-deepmind"],
    ]);
    // 2 de 142: lectura parcial, nunca cierra vacantes por ausencia.
    expect(r.complete).toBe(false);
    expect(r.note).toMatch(/2 de 142/);
  });

  it("si entran todas en la primera página, la lectura es completa", async () => {
    const r = await googlecareers(gsrc("company=DeepMind&q=radiology"), net({ [GOOGLE_CAREERS_RESULTS]: RESULTS(2) }));
    expect(r).toMatchObject({ complete: true, received: 2 });
  });

  it("una página sin lista ni total es un error de formato, no «sin vacantes»", async () => {
    await expect(googlecareers(gsrc("company=DeepMind"), net({ [GOOGLE_CAREERS_RESULTS]: page("<p>Something went wrong</p>") }))).rejects.toMatchObject({ kind: "invalid" });
  });

  it("no lee si robots.txt no lo permite", async () => {
    const n = net({ "https://www.google.com/robots.txt": text("User-agent: *\nDisallow: /about/careers/"), [GOOGLE_CAREERS_RESULTS]: RESULTS(2) });
    await expect(googlecareers(gsrc("company=DeepMind"), n)).rejects.toMatchObject({ kind: "blocked" });
    expect(n.calls.some((u) => u.startsWith(GOOGLE_CAREERS_RESULTS))).toBe(false);
  });

  it("el parser ignora links que no son de Google", () => {
    const html = `<ul><li><h3>Phishing</h3><a href="https://evil.example/jobs/results/123456789-x">x</a></li></ul>`;
    expect(parseGoogleCareers(html, GOOGLE_CAREERS_RESULTS).jobs).toEqual([]);
  });

  it("la descripción sale de las secciones del detalle", async () => {
    const detail = `<div class="DkhPwc"><div class="sPeqm"><h2>Radiological Expert, DeepMind</h2></div>
      <div class="KwJkGe"><h3>Minimum qualifications:</h3><ul><li>PhD in medical physics.</li></ul><h3>Preferred qualifications:</h3><ul><li>Experience with imaging datasets.</li></ul></div>
      <div class="aG5W3"><h3>About the job</h3><p>Help evaluate Gemini on radiology tasks.</p></div>
      <div class="BDNOWe"><h3>Responsibilities</h3><ul><li>Design evaluation protocols.</li></ul></div>
      <div class="bE3reb">Information collected and processed as part of your Google Careers profile…</div></div>`;
    const d = googleCareersDescription(`<html><body>${detail}</body></html>`);
    expect(d).toContain("PhD in medical physics");
    expect(d).toContain("Help evaluate Gemini");
    expect(d).toContain("Design evaluation protocols");
    expect(d).not.toContain("Information collected");
    const url = "https://www.google.com/about/careers/applications/jobs/results/105510380859466438-radiological-expert-deepmind";
    const n = net({ [url]: page(detail) });
    expect(await fetchDescription({ provider: "googlecareers", externalBoardId: "company=DeepMind" }, { externalId: "105510380859466438", url }, n)).toContain("Help evaluate Gemini");
  });
});

/* ---------- Búsquedas embebidas en el código (DeepSeek) ---------- */

const MOKA = "https://app.mokahr.com/social-recruitment/high-flyer/140576";
const DEEPSEEK_DOC = {
  crawledAt: "2026-12-01T10:02:45.914Z",
  sourceUrl: `${MOKA}#`,
  total: "2",
  functionCategories: [{ type: "item", name: "全栈开发/算法" }],
  jobs: [
    {
      id: "2eb2e75d-29f3-47b5-bb10-39f12547d398",
      title: "Agent 平台开发工程师",
      functionName: "全栈开发/算法",
      locations: ["北京市 海淀区", "浙江 拱墅区"],
      descriptionHtml: '<p><strong>【团队使命】</strong></p><p>构建 "RSI" 链路组件, it\'s the core.</p>',
      detailUrl: `${MOKA}#/job/2eb2e75d-29f3-47b5-bb10-39f12547d398`,
      submitUrl: `${MOKA}#/job/2eb2e75d-29f3-47b5-bb10-39f12547d398/apply`,
    },
    { id: "bae809fb-1978-4401-b209-34067b26569d", title: "AI 产品经理", functionName: "产品部门", locations: ["北京市"], descriptionHtml: "<p>负责产品规划</p>", detailUrl: `${MOKA}#/job/bae809fb-1978-4401-b209-34067b26569d` },
  ],
};
const asJsLiteral = (o: unknown) => `'${JSON.stringify(o).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const BUNDLE = `"use strict";var eM=JSON.parse('{"Y":["Agent 平台开发工程师","AI 产品经理"]}'),eT=JSON.parse(${asJsLiteral(DEEPSEEK_DOC)});function x(){return eT.jobs}`;
const SHELL = page('<div id="root"></div>', '<title>DeepSeek 招聘</title><script defer="defer" src="/static/main.4793e4144e.js"></script><link href="/static/main.9fcb5911e1.css" rel="stylesheet">');
const deepseekRoutes = () => ({
  "https://talent.deepseek.com/robots.txt": text("User-agent: *\nAllow: /\n"),
  "https://talent.deepseek.com/static/main.4793e4144e.js": () => new Response(BUNDLE, { headers: { "content-type": "application/javascript" } }),
  "https://talent.deepseek.com": SHELL,
});

describe("búsquedas embebidas en el código (DeepSeek)", () => {
  it("resuelve los escapes de un literal de JavaScript", () => {
    expect(unescapeJsString(String.raw`a\'b\\c\"dé\x41\n`)).toBe("a'b\\c\"déA\n");
    expect(embeddedJobsIn(BUNDLE)?.jobs).toHaveLength(2);
    expect(embeddedJobsIn('var a=JSON.parse(\'{"Y":[1,2]}\');')).toBeNull();
  });

  it("talent.deepseek.com se resuelve como página con búsquedas en su código", async () => {
    expect(await resolveSource("https://talent.deepseek.com/", net(deepseekRoutes()))).toMatchObject({ provider: "embedded", externalBoardId: null, status: "pending", resolvedUrl: "https://talent.deepseek.com/" });
  });

  it("lee título, área, ubicaciones, descripción y link al aviso; completa si vinieron todas", async () => {
    const s = { id: "s", companyId: "c", provider: "embedded", careersUrl: "https://talent.deepseek.com/", externalBoardId: null, resolvedUrl: "https://talent.deepseek.com/" } as CompanySource;
    const r = await embedded(s, net(deepseekRoutes()));
    expect(r).toMatchObject({ complete: true, received: 2 });
    expect(r.jobs[0]).toMatchObject({
      externalId: "2eb2e75d-29f3-47b5-bb10-39f12547d398",
      title: "Agent 平台开发工程师",
      department: "全栈开发/算法",
      location: "北京市 海淀区 · 浙江 拱墅区",
      url: `${MOKA}#/job/2eb2e75d-29f3-47b5-bb10-39f12547d398`,
    });
    expect(r.jobs[0].description).toContain(`构建 "RSI" 链路组件, it's the core.`);
  });

  it("si la página ya no trae las búsquedas, es un error (no «sin vacantes»)", async () => {
    const s = { id: "s", companyId: "c", provider: "embedded", careersUrl: "https://talent.deepseek.com/", externalBoardId: null } as CompanySource;
    const n = net({ ...deepseekRoutes(), "https://talent.deepseek.com/static/main.4793e4144e.js": () => new Response("var a=1;") });
    await expect(embedded(s, n)).rejects.toMatchObject({ kind: "invalid" });
  });

  it("una página con contenido propio no dispara la lectura de scripts", async () => {
    const long = `<h1>Trabajá con nosotros</h1>${"<p>Somos una empresa con muchas ganas de crecer y sumar talento.</p>".repeat(60)}`;
    const n = net({ "https://acme.com/careers": page(long, '<script src="/static/app.js"></script>'), "https://acme.com/static/app.js": () => new Response(BUNDLE) });
    expect(await resolveSource("https://acme.com/careers", n)).toMatchObject({ provider: "careers", status: "manual" });
    expect(n.calls.some((u) => u.endsWith("/static/app.js"))).toBe(false);
  });

  it("sólo mira scripts del mismo sitio", async () => {
    const n = net({ "https://jobs.acme.com": page('<div id="app"></div>', '<script src="https://cdn.other.com/main.js"></script>'), "https://cdn.other.com/main.js": () => new Response(BUNDLE) });
    expect(await resolveSource("https://jobs.acme.com/", n)).toMatchObject({ provider: "careers", status: "manual" });
    expect(n.calls.some((u) => u.includes("cdn.other.com"))).toBe(false);
  });
});

/* ---------- Links con ruta en el hash (MokaHR) ---------- */

describe("avisos que se distinguen por la ruta del hash", () => {
  const a = `${MOKA}#/job/2eb2e75d-29f3-47b5-bb10-39f12547d398`;
  const b = `${MOKA}#/job/bae809fb-1978-4401-b209-34067b26569d`;

  it("dos avisos de Moka no se colapsan en uno (Radar y Match)", () => {
    expect(canonicalUrl(a)).not.toBe(canonicalUrl(b));
    expect(matchCanonicalUrl(a)).not.toBe(matchCanonicalUrl(b));
    expect(matchCanonicalUrl(`${a}/apply`)).toBe(matchCanonicalUrl(a));
  });

  it("un hash común (ancla) se sigue ignorando, igual que los utm", () => {
    expect(canonicalUrl("https://acme.com/jobs/1?utm_source=x#apply")).toBe(canonicalUrl("https://acme.com/jobs/1"));
    expect(matchCanonicalUrl("https://acme.com/jobs/1#top")).toBe(matchCanonicalUrl("https://acme.com/jobs/1"));
  });

  it("la URL guardada se actualiza aunque el contenido no cambie", () => {
    const ctx = { sourceId: "src_ds", companyId: "c", now: new Date("2026-12-08T19:00:00Z") };
    const job = { externalId: "2eb2e75d", title: "Agent 平台开发工程师", url: a, location: "北京市", remoteType: "desconocido" as const, department: "", publishedAt: null, description: "" };
    const first = applySnapshot(null, { jobs: [job], complete: true, received: 1 }, ctx);
    // Simula un registro guardado con la regla vieja (sin la ruta del hash).
    const stale = structuredClone(first.doc);
    for (const j of Object.values(stale.jobs)) j.canonicalUrl = canonicalUrl(MOKA);
    const again = applySnapshot(stale, { jobs: [job], complete: true, received: 1 }, ctx);
    expect(Object.values(again.doc.jobs)[0].canonicalUrl).toBe(canonicalUrl(a));
    expect(again.counts).toMatchObject({ unchanged: 1, modified: 0 });
  });
});

describe("conteo de vacantes activas", () => {
  const src = (id: string, provider: string, board: string | null, openJobs: number, read = true) => ({ id, provider, externalBoardId: board, openJobs, lastSuccessAt: read ? "2026-12-08T19:45:00Z" : null }) as CompanySource;
  const view = (sources: CompanySource[]) => ({ sources }) as TargetView;

  it("las fuentes que leen el mismo tablero cuentan una vez (DeepMind: 3 × Google Careers)", () => {
    expect(openJobsLabel(view([src("a", "googlecareers", "company=DeepMind", 20), src("b", "googlecareers", "company=DeepMind", 20), src("c", "googlecareers", "company=DeepMind", 20), src("d", "greenhouse", "deepmind", 0, false)]))).toBe("20 activas");
  });

  it("tableros distintos se suman y lo nunca leído no cuenta", () => {
    expect(openJobsLabel(view([src("a", "googlecareers", "company=DeepMind", 20), src("b", "googlecareers", "company=DeepMind&q=marketing", 3), src("c", "embedded", null, 31)]))).toBe("54 activas");
    expect(openJobsLabel(view([src("a", "greenhouse", "deepmind", 0, false)]))).toBe("Sin revisar");
  });
});
