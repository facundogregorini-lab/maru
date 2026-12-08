import { load } from "cheerio";
import { companyDomain, fold, hostOf } from "../identity";
import type { CompanySource, SourceProvider } from "../types";
import { findEmbeddedJobs, googleCareersQuery, looksLikeAppShell, parseJsonLdJobs, robotsAllowed } from "./adapters";
import { NetError, assertSafeUrl, explainError, safeGet, safeGetJson, safeGetPrefix, sanitizeError, type NetOptions } from "./net";

/**
 * Resolución de la fuente de una empresa a partir de su link de Careers:
 * 1. el link ya es de un ATS (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Teamtailor, Recruitee, Personio);
 * 2. si no, se lee la página (redirects validados) y se buscan señales en el HTML y los scripts: links, iframes,
 *    scripts embebidos, llamadas a las APIs de los ATS y job ids de Greenhouse (gh_jid);
 * 3. antes de rendirse, se prueban los ATS conocidos con boards candidatos sacados del dominio, del subdominio y del
 *    nombre (feverup, openai, spacex…), y se acepta sólo si la API pública responde con vacantes;
 * 4. si no hay ATS y robots lo permite, JSON-LD JobPosting; 5. si la página se arma con JavaScript, búsquedas
 *    embebidas en su código (`embedded`); 6. si nada, `manual`. Google Careers cuenta como ATS (`googlecareers`).
 */

export type AtsProvider = Extract<SourceProvider, "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "teamtailor" | "recruitee" | "personio" | "bamboohr" | "workday" | "googlecareers">;
export type AtsRef = { provider: AtsProvider; boardId: string; region?: "us" | "eu" };

const BAD_SLUGS = new Set(["embed", "jobs", "job_board", "v1", "v3", "api", "posting-api", "careers", "js", "www", "apply", "j", "widget", "accounts", "postings", "job-board", "static", "assets", "cdn"]);
const okSlug = (s: string | null | undefined) => !!s && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(s) && !BAD_SLUGS.has(s.toLowerCase());

/** ATS a partir de una URL (link directo, API o embed). */
export function atsFromUrl(raw: string): AtsRef | null {
  let u: URL;
  try {
    u = new URL(raw.trim().replace(/^\/\//, "https://"));
  } catch {
    return null;
  }
  const google = googleCareersQuery(u.toString());
  if (google) return { provider: "googlecareers", boardId: google };
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);
  const eu = host.includes(".eu.") ? "eu" : "us";
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const forParam = u.searchParams.get("for");
    if (okSlug(forParam)) return { provider: "greenhouse", boardId: forParam!, region: eu };
    if (/^boards-api/.test(host) && parts[0] === "v1" && parts[1] === "boards" && okSlug(parts[2])) return { provider: "greenhouse", boardId: parts[2], region: eu };
    if (/^(job-boards|boards)(\.eu)?\.greenhouse\.io$/.test(host) && okSlug(parts[0])) return { provider: "greenhouse", boardId: parts[0], region: eu };
    return null;
  }
  if (/^jobs(\.eu)?\.lever\.co$/.test(host) && okSlug(parts[0])) return { provider: "lever", boardId: parts[0], region: eu };
  if (/^api(\.eu)?\.lever\.co$/.test(host) && parts[1] === "postings" && okSlug(parts[2])) return { provider: "lever", boardId: parts[2], region: eu };
  if (host === "jobs.ashbyhq.com" && okSlug(parts[0])) return { provider: "ashby", boardId: parts[0] };
  if (host === "api.ashbyhq.com" && parts[0] === "posting-api" && parts[1] === "job-board" && okSlug(parts[2])) return { provider: "ashby", boardId: parts[2] };
  if (host === "apply.workable.com") {
    const i = parts[0] === "api" ? parts.indexOf("accounts") + 1 : 0;
    if (i >= 0 && okSlug(parts[i])) return { provider: "workable", boardId: parts[i] };
  }
  if (/(^|\.)workable\.com$/.test(host) && host !== "apply.workable.com" && host !== "www.workable.com") {
    const sub = host.split(".")[0];
    if (okSlug(sub)) return { provider: "workable", boardId: sub };
  }
  if ((host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") && okSlug(parts[0])) return { provider: "smartrecruiters", boardId: parts[0] };
  if (host === "api.smartrecruiters.com" && parts[1] === "companies" && okSlug(parts[2])) return { provider: "smartrecruiters", boardId: parts[2] };
  const tt = host.match(/^([a-z0-9-]+)\.teamtailor\.com$/);
  if (tt && okSlug(tt[1]) && tt[1] !== "app") return { provider: "teamtailor", boardId: host };
  const rc = host.match(/^([a-z0-9-]+)\.recruitee\.com$/);
  if (rc && okSlug(rc[1])) return { provider: "recruitee", boardId: rc[1] };
  const ps = host.match(/^([a-z0-9-]+)\.jobs\.personio\.(de|com)$/);
  if (ps && okSlug(ps[1])) return { provider: "personio", boardId: ps[1] };
  const wd = host.match(/^([a-z0-9-]+)\.(wd\d{1,3})\.myworkdayjobs\.com$/);
  if (wd) {
    // El sitio es el primer segmento que no es un idioma (/en-US/External/… → External).
    const site = parts.find((p) => !/^[a-z]{2}(-[A-Z]{2})?$/.test(p));
    if (site && /^[A-Za-z0-9_-]{1,80}$/.test(site) && !["wday", "job", "jobs"].includes(site.toLowerCase())) return { provider: "workday", boardId: `${wd[1]}.${wd[2]}/${site}` };
  }
  const bb = host.match(/^([a-z0-9-]+)\.bamboohr\.com$/);
  if (bb && okSlug(bb[1]) && bb[1] !== "www" && bb[1] !== "api") return { provider: "bamboohr", boardId: bb[1] };
  return null;
}

/** Patrones de ATS en el HTML y en el código de los scripts (también llamadas XHR a sus APIs). */
const INLINE: RegExp[] = [
  /https?:\\?\/\\?\/(?:job-boards|boards)(?:\.eu)?\.greenhouse\.io\\?\/(?:embed\\?\/job_board(?:\\?\/js)?\?for=)?[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/boards-api(?:\.eu)?\.greenhouse\.io\\?\/v1\\?\/boards\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/jobs(?:\.eu)?\.lever\.co\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/api(?:\.eu)?\.lever\.co\\?\/v0\\?\/postings\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/jobs\.ashbyhq\.com\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/api\.ashbyhq\.com\\?\/posting-api\\?\/job-board\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/apply\.workable\.com\\?\/(?:api\\?\/v\d\\?\/(?:widget\\?\/)?accounts\\?\/)?[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/(?:jobs|careers)\.smartrecruiters\.com\\?\/[A-Za-z0-9._-]+/g,
  /https?:\\?\/\\?\/[a-z0-9-]+\.teamtailor\.com/g,
  /https?:\\?\/\\?\/[a-z0-9-]+\.recruitee\.com/g,
  /https?:\\?\/\\?\/[a-z0-9-]+\.jobs\.personio\.(?:de|com)/g,
  /https?:\\?\/\\?\/[a-z0-9-]+\.bamboohr\.com/g,
  /https?:\\?\/\\?\/[a-z0-9-]+\.wd\d{1,3}\.myworkdayjobs\.com(?:\\?\/[A-Za-z]{2}-[A-Z]{2})?\\?\/[A-Za-z0-9_-]+/g,
  /https?:\\?\/\\?\/(?:www\.)?google\.com\\?\/about\\?\/careers\\?\/applications\\?\/jobs\\?\/results\\?\/?\?[^"'\s<>\\]+/g,
];

/** Busca un ATS en el HTML (links, iframes, scripts y su código). Devuelve el más frecuente. */
export function atsInHtml(html: string, baseUrl: string): AtsRef | null {
  const $ = load(html);
  const counts = new Map<string, { ref: AtsRef; n: number }>();
  const add = (abs: string) => {
    const ref = atsFromUrl(abs.replace(/\\\//g, "/").replace(/&amp;/g, "&"));
    if (!ref) return;
    const k = `${ref.provider}:${ref.boardId.toLowerCase()}`;
    const cur = counts.get(k) ?? { ref, n: 0 };
    cur.n++;
    counts.set(k, cur);
  };
  $("a[href], iframe[src], script[src], link[href], form[action]").each((_, el) => {
    const v = $(el).attr("href") ?? $(el).attr("src") ?? $(el).attr("action");
    if (!v) return;
    try {
      add(new URL(v, baseUrl).toString());
    } catch {
      // link inválido
    }
  });
  for (const re of INLINE) for (const m of html.matchAll(re)) add(m[0]);
  // Teamtailor en un dominio propio: el sitio carga sus recursos desde teamtailor-cdn.
  if (!counts.size && /teamtailor-cdn|teamtailor\.com\/?\?utm/i.test(html)) {
    const h = hostOf(baseUrl);
    if (h) counts.set("tt", { ref: { provider: "teamtailor", boardId: h }, n: 1 });
  }
  return [...counts.values()].sort((a, b) => b.n - a.n)[0]?.ref ?? null;
}

/** Job ids de Greenhouse en la página (?gh_jid=123, data-gh-jid): sirven para confirmar un board candidato. */
export function greenhouseJobIds(html: string): string[] {
  return [...new Set([...html.matchAll(/gh_jid(?:=|["']?\s*:\s*["']?)(\d{5,})/g)].map((m) => m[1]))].slice(0, 5);
}

/** ATS que Radar todavía no lee: se informa en la nota para que la persona sepa por qué queda manual. */
const UNSUPPORTED: [RegExp, string][] = [
  [/rippling(-ats)?\.com\/[^"']*jobs|ats\.rippling\.com/i, "Rippling"],
  [/jobs\.gem\.com/i, "Gem"],
  [/icims\.com/i, "iCIMS"],
  [/jobvite\.com/i, "Jobvite"],
];
export function unsupportedAts(html: string): string | null {
  return UNSUPPORTED.find(([re]) => re.test(html))?.[1] ?? null;
}

const compact = (s: string) => fold(s).replace(/[^a-z0-9]/g, "");
/** Nombre comparable: sin sufijos societarios ni genéricos ("Acme Inc", "Mistral AI", "Acme GmbH"). */
const coreName = (s: string) => compact(fold(s).replace(/\b(inc|llc|ltd|gmbh|s\.?a\.?|srl|sas|corp|corporation|company|co|ai|hq|technologies|labs|careers|jobs)\b\.?/g, " "));

const GENERIC_SUB = new Set(["www", "careers", "career", "jobs", "job", "work", "join", "apply", "empleos", "trabajos", "trabaja", "talent", "hiring", "boards", "team"]);

export type Candidate = { slug: string; strong: boolean };

/**
 * Boards candidatos. «Fuertes»: salen del dominio o del subdominio de la empresa (feverup.com → feverup). «Débiles»:
 * del nombre (Fever → fever); para aceptarlos hace falta una confirmación extra (nombre del board o job id).
 */
export function boardCandidates(companyName: string, urls: string[]): Candidate[] {
  const out = new Map<string, boolean>();
  for (const u of urls) {
    const host = hostOf(u);
    if (!host) continue;
    const domain = companyDomain(u);
    if (!domain) continue;
    const label = domain.split(".")[0];
    out.set(label, true);
    const sub = host.replace(/^www\./, "").split(".");
    if (sub.length > domain.split(".").length && !GENERIC_SUB.has(sub[0])) out.set(sub[0], true);
  }
  for (const n of [compact(companyName), coreName(companyName), fold(companyName).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")]) {
    if (n && !out.has(n)) out.set(n, false);
  }
  return [...out].filter(([s]) => /^[a-z0-9][a-z0-9-]{1,60}$/.test(s)).slice(0, 5).map(([slug, strong]) => ({ slug, strong }));
}

const hasJobsPrefix = (text: string) => /"(jobs|offers|content)"\s*:\s*\[\s*\{/.test(text);

/**
 * Prueba los ATS conocidos con los candidatos y valida que respondan con vacantes, leyendo sólo el principio de la
 * respuesta (un board grande no se baja entero para sondear). Workable sólo se usa si aparece en la página:
 * sondear cuentas inexistentes hace que bloquee las IPs.
 */
export async function probeBoards(companyName: string, urls: string | string[], net: NetOptions, opts: { greenhouseJobIds?: string[] } = {}): Promise<AtsRef | null> {
  const list = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
  const cands = boardCandidates(companyName, list);
  if (!cands.length) return null;
  const quiet: NetOptions = { ...net, retries: 0, timeoutMs: 10_000 };
  const name = coreName(companyName);
  const prefix = async (url: string, accept = "application/json") => {
    try {
      return await safeGetPrefix(url, 4096, { ...quiet, accept });
    } catch {
      return null;
    }
  };

  for (const { slug, strong } of cands) {
    // Greenhouse: nombre del board (barato) y, si hace falta, que tenga vacantes o el job id de la página.
    try {
      const b = (await safeGetJson(`https://boards-api.greenhouse.io/v1/boards/${slug}`, { ...quiet, maxBytes: 200_000 })) as { name?: unknown };
      if (b && typeof b.name === "string") {
        const nameOk = coreName(b.name) === name || compact(b.name) === slug;
        let idOk = false;
        for (const id of opts.greenhouseJobIds ?? []) {
          const r = await prefix(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs/${id}`);
          if (r?.status === 200) idOk = true;
        }
        if (nameOk || idOk || strong) {
          const jobs = await prefix(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs`);
          if (jobs?.status === 200 && hasJobsPrefix(jobs.text)) return { provider: "greenhouse", boardId: slug, region: /\.eu\.greenhouse\.io/.test(jobs.text) ? "eu" : "us" };
        }
      }
    } catch {
      // no existe
    }
    // El resto no devuelve el nombre de la empresa: el board tiene que llamarse como la empresa entera
    // (innova.space → «innova» es otra empresa en Personio; openai.com → «openai» sí).
    if (!strong && list.some((u) => companyDomain(u))) continue;
    if (slug !== compact(companyName) && slug !== coreName(companyName)) continue;
    const ashby = await prefix(`https://api.ashbyhq.com/posting-api/job-board/${slug}`);
    if (ashby?.status === 200 && hasJobsPrefix(ashby.text)) return { provider: "ashby", boardId: slug };
    for (const region of ["us", "eu"] as const) {
      const lever = await prefix(`https://api${region === "eu" ? ".eu" : ""}.lever.co/v0/postings/${slug}?mode=json&limit=1`);
      if (lever?.status === 200 && /^\s*\[\s*\{/.test(lever.text)) return { provider: "lever", boardId: slug, region };
    }
    const sr = await prefix(`https://api.smartrecruiters.com/v1/companies/${slug}/postings?limit=1`);
    if (sr?.status === 200 && hasJobsPrefix(sr.text)) return { provider: "smartrecruiters", boardId: slug };
    const rc = await prefix(`https://${slug}.recruitee.com/api/offers/`);
    if (rc?.status === 200 && hasJobsPrefix(rc.text)) return { provider: "recruitee", boardId: slug };
    const tt = await prefix(`https://${slug}.teamtailor.com/jobs.rss?per_page=1`, "application/rss+xml");
    if (tt?.status === 200 && /<item>/i.test(tt.text)) return { provider: "teamtailor", boardId: `${slug}.teamtailor.com` };
    const ps = await prefix(`https://${slug}.jobs.personio.de/xml`, "application/xml");
    if (ps?.status === 200 && /<position>/i.test(ps.text)) return { provider: "personio", boardId: slug };
    const bb = await prefix(`https://${slug}.bamboohr.com/careers/list`);
    if (bb?.status === 200 && /"result"\s*:\s*\[\s*\{/.test(bb.text)) return { provider: "bamboohr", boardId: slug };
  }
  return null;
}

export type Resolution = Pick<CompanySource, "provider" | "externalBoardId" | "region" | "resolvedUrl" | "status" | "statusNote"> & { attempts: number };

const found = (ref: AtsRef, resolvedUrl: string | null, note: string, attempts: number): Resolution => ({ provider: ref.provider, externalBoardId: ref.boardId, region: ref.region, resolvedUrl, status: "pending", statusNote: note, attempts });

export async function resolveSource(careersUrl: string, net: NetOptions = {}, opts: { companyName?: string; companyDomain?: string | null } = {}): Promise<Resolution> {
  let attempts = 0;
  const counted: NetOptions = { ...net, onAttempt: () => { attempts++; net.onAttempt?.(); } };
  const direct = atsFromUrl(careersUrl);
  if (direct) return found(direct, careersUrl, "ATS detectado en el link", attempts);

  const urls = [careersUrl, ...(opts.companyDomain ? [`https://${opts.companyDomain}`] : [])];
  const probe = async (ids: string[] = []) => (opts.companyName ? probeBoards(opts.companyName, urls, counted, { greenhouseJobIds: ids }) : null);

  // robots.txt antes de leer la página de la empresa. Aunque no se pueda leer, se prueban los ATS públicos.
  let pageError: unknown = null;
  let page: Awaited<ReturnType<typeof safeGet>> | null = null;
  try {
    await assertSafeUrl(careersUrl, net.resolve);
    if (!(await robotsAllowed(careersUrl, counted))) pageError = new NetError("robots.txt no permite leer la página", "blocked");
    else page = await safeGet(careersUrl, { ...counted, accept: "text/html", maxBytes: 5 * 1024 * 1024, timeoutMs: 20_000, retries: 1 });
  } catch (err) {
    pageError = err;
  }

  if (page) {
    const viaRedirect = atsFromUrl(page.url);
    if (viaRedirect) return found(viaRedirect, page.url, "ATS detectado por redirección", attempts);
    const inHtml = atsInHtml(page.text, page.url);
    if (inHtml) return found(inHtml, page.url, "ATS detectado en la página", attempts);
    const ids = greenhouseJobIds(page.text);
    const probed = await probe(ids);
    if (probed) return found(probed, page.url, ids.length ? "Board de Greenhouse confirmado por los avisos de la página" : "Board encontrado probando los ATS y confirmado por su API", attempts);
    if (parseJsonLdJobs(page.text, page.url).length) return { provider: "jsonld", externalBoardId: null, resolvedUrl: page.url, status: "pending", statusNote: "La página publica JobPosting (JSON-LD)", attempts };
    // Páginas que se arman con JavaScript (talent.deepseek.com): las búsquedas pueden venir en su propio código.
    if (looksLikeAppShell(page.text)) {
      const emb = await findEmbeddedJobs(page.text, page.url, counted).catch(() => null);
      if (emb) return { provider: "embedded", externalBoardId: null, resolvedUrl: page.url, status: "pending", statusNote: `La página trae ${emb.doc.jobs.length} búsquedas en su código`, attempts };
    }
    const other = unsupportedAts(page.text);
    return { provider: "careers", externalBoardId: null, resolvedUrl: page.url, status: "manual", statusNote: other ? `Usa ${other}, que Radar todavía no lee. Si conocés otro link de empleos, agregalo.` : "No encontramos un ATS público ni avisos en la página. Si conocés el link de Greenhouse, Lever, Ashby u otro ATS, agregalo.", attempts };
  }

  const probed = await probe();
  if (probed) return found(probed, null, "Board encontrado probando los ATS y confirmado por su API", attempts);
  const blocked = pageError instanceof NetError && pageError.kind === "blocked";
  return { provider: "careers", externalBoardId: null, resolvedUrl: null, status: blocked ? "manual" : "error", statusNote: pageError ? explainError(pageError) : sanitizeError(pageError), attempts };
}

/** Rutas típicas de empleos de un dominio, en orden. */
const CAREERS_LINK = /(trabaj[aá]|emple(o|os)|careers?|jobs?|carreras?|sumate|unite|[uú]nete|b[uú]squedas|vacantes|join[- ]us|work[- ]with[- ]us|rrhh|talento)/i;

/**
 * Links de empleo en la home de la empresa («Trabajar en INVAP», «Sumate», «Careers»): del mismo dominio o de un ATS.
 * Los más específicos primero; hasta `max`.
 */
export function careersLinksIn(html: string, baseUrl: string, max = 3): string[] {
  const $ = load(html);
  const domain = companyDomain(baseUrl);
  const out: { url: string; score: number }[] = [];
  $("a[href]").each((_, el) => {
    const href = $(el).attr("href") ?? "";
    const text = $(el).text().replace(/\s+/g, " ").trim().slice(0, 80);
    let url: URL;
    try {
      url = new URL(href, baseUrl);
    } catch {
      return;
    }
    if (url.protocol !== "https:") return;
    const own = companyDomain(url.toString()) === domain;
    if (!own && !atsFromUrl(url.toString())) return;
    const inText = CAREERS_LINK.test(text);
    const inPath = CAREERS_LINK.test(url.pathname + url.hostname.split(".")[0]);
    // Notas de prensa («los trabajos finalistas del concurso…») no son la página de empleos.
    if (!inText && !inPath) return;
    if (url.pathname.split("/").filter(Boolean).some((seg) => seg.length > 45)) return;
    out.push({ url: url.toString().replace(/#.*$/, ""), score: (inText ? 2 : 0) + (inPath ? 1 : 0) + (atsFromUrl(url.toString()) ? 3 : 0) });
  });
  return [...new Map(out.sort((a, b) => b.score - a.score).map((x) => [x.url, x])).keys()].slice(0, max);
}

/** Workday: boardId «tenant.wdN/sitio» → página pública del sitio. */
export function workdayBoardUrl(boardId: string): string {
  const [hostPart, site] = boardId.split("/");
  return `https://${hostPart}.myworkdayjobs.com/${site}`;
}

export function careersPaths(domain: string): string[] {
  return [`https://${domain}/careers`, `https://${domain}/careers/search`, `https://${domain}/jobs`, `https://careers.${domain}`, `https://jobs.${domain}`];
}
