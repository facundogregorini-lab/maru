import { load } from "cheerio";
import { z } from "zod";
import { normalizeAshby, normalizeGreenhouse, normalizeLever, type Board } from "../../match/connectors";
import { htmlToText } from "../../match/text";
import type { NormalizedPosting } from "../../match/types";
import type { CompanySource, RemoteType, SourceProvider } from "../types";
import { NetError, safeGet, safeGetJson, type NetOptions } from "./net";

/**
 * Adaptadores de fuentes con una interfaz común. Cada uno lee UNA fuente (global, no por persona),
 * valida la respuesta con Zod y devuelve un snapshot normalizado. `complete` = vino entero: sólo un snapshot
 * completo puede contar ausencias para cerrar vacantes. Nada de LinkedIn ni de eludir login, CAPTCHA o robots.
 */

export type RadarPosting = {
  externalId: string;
  title: string;
  url: string;
  location: string;
  remoteType: RemoteType;
  department: string;
  publishedAt: string | null;
  description: string;
};

export type Snapshot = {
  jobs: RadarPosting[];
  complete: boolean;
  received: number;
  /** Ids que la fuente informa como cerrados explícitamente (si los da). */
  closedIds?: string[];
  /** Ajustes que descubre la lectura (región de Lever, URL final). */
  patch?: Partial<Pick<CompanySource, "region" | "resolvedUrl">>;
  note?: string;
};

export type Adapter = (source: CompanySource, net: NetOptions) => Promise<Snapshot>;

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
function slugOf(source: CompanySource): string {
  const s = source.externalBoardId ?? "";
  if (!SLUG.test(s)) throw new NetError("Board inválido", "invalid");
  return encodeURIComponent(s);
}

const MAX_DESC = 4000;
const clip = (s: string | undefined | null, n: number) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const httpsOr = (u: string, fallback: string) => {
  try {
    return new URL(u).protocol === "https:" ? u : fallback;
  } catch {
    return fallback;
  }
};
const REMOTE: Record<string, RemoteType> = { remoto: "remoto", hibrido: "hibrido", presencial: "presencial", desconocido: "desconocido" };

function fromNormalized(p: NormalizedPosting, fallbackUrl: string): RadarPosting {
  return {
    externalId: clip(p.externalId, 120),
    title: clip(p.title, 200),
    url: httpsOr(p.sourceUrl, fallbackUrl),
    location: clip(p.locations.join(" · "), 200),
    remoteType: REMOTE[p.workplace.value] ?? "desconocido",
    department: clip(p.department, 120),
    publishedAt: p.publishedAt,
    description: (p.descriptionText ?? "").slice(0, MAX_DESC),
  };
}

const board = (source: CompanySource, sourceId: Board["sourceId"]): Board => ({
  sourceId,
  boardId: `${sourceId}:${source.externalBoardId}`,
  slug: source.externalBoardId ?? "",
  region: source.region,
  company: "",
});

/* ---------- Límites por proveedor ---------- */

/**
 * Tope de bytes y de tiempo por proveedor (no uno global chico): los listados sin descripción de boards
 * grandes pesan varios MB (SpaceX en Greenhouse: 2,9k avisos, 2,8 MB; OpenAI en Ashby: 874 avisos, 14,6 MB).
 */
export const LIMITS = {
  greenhouse: { maxBytes: 25 * 1024 * 1024, timeoutMs: 40_000 },
  ashby: { maxBytes: 45 * 1024 * 1024, timeoutMs: 45_000 },
  lever: { maxBytes: 10 * 1024 * 1024, timeoutMs: 30_000 },
  workable: { maxBytes: 10 * 1024 * 1024, timeoutMs: 30_000 },
  smartrecruiters: { maxBytes: 5 * 1024 * 1024, timeoutMs: 30_000 },
  teamtailor: { maxBytes: 10 * 1024 * 1024, timeoutMs: 30_000 },
  recruitee: { maxBytes: 20 * 1024 * 1024, timeoutMs: 30_000 },
  personio: { maxBytes: 10 * 1024 * 1024, timeoutMs: 30_000 },
  bamboohr: { maxBytes: 5 * 1024 * 1024, timeoutMs: 30_000 },
  workday: { maxBytes: 1024 * 1024, timeoutMs: 20_000 },
  page: { maxBytes: 5 * 1024 * 1024, timeoutMs: 20_000 },
  googlecareers: { maxBytes: 6 * 1024 * 1024, timeoutMs: 25_000 },
  script: { maxBytes: 6 * 1024 * 1024, timeoutMs: 20_000 },
  detail: { maxBytes: 3 * 1024 * 1024, timeoutMs: 15_000 },
} as const;

const withLimit = (net: NetOptions, l: { maxBytes: number; timeoutMs: number }): NetOptions => ({ maxBytes: l.maxBytes, timeoutMs: l.timeoutMs, ...net });

/* ---------- Modalidad: una sola regla para todos los proveedores ---------- */

/**
 * 1. El texto de la ubicación manda si dice híbrido o remoto ("Remote-Friendly, United States", "US - Remote").
 * 2. Si no, el tipo de lugar estructurado (workplaceType / remote / hybrid / on_site).
 * 3. Si no, isRemote. 4. Si no, lo que dedujo el normalizador. Si nada, desconocido.
 */
export function remoteTypeFrom(input: { location?: string | null; workplaceType?: string | null; isRemote?: boolean | null; fallback?: RemoteType }): RemoteType {
  const t = ` ${(input.location ?? "").toLowerCase()} `;
  if (/\b(hybrid|h[ií]brido)\b/.test(t)) return "hibrido";
  if (/\b(remote|remoto|anywhere|work from home|distributed|teletrabajo)\b/.test(t)) return "remoto";
  const w = (input.workplaceType ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  if (w === "remote") return "remoto";
  if (w === "hybrid") return "hibrido";
  if (w === "onsite" || w === "inoffice" || w === "inperson" || w === "office") return "presencial";
  if (input.isRemote === true) return "remoto";
  if (input.isRemote === false) return "presencial";
  if (/\b(on-?site|in office|presencial|in-person)\b/.test(t)) return "presencial";
  return input.fallback && input.fallback !== "desconocido" ? input.fallback : "desconocido";
}

/* ---------- Greenhouse (Job Board API) ---------- */

const ghJob = z.looseObject({
  id: z.union([z.number(), z.string()]),
  title: z.string().min(1),
  absolute_url: z.string().url(),
  content: z.string().optional().nullable(),
  updated_at: z.string().optional().nullable(),
  first_published: z.string().optional().nullable(),
  location: z.looseObject({ name: z.string().optional().nullable() }).optional().nullable(),
});
const ghSchema = z.object({ jobs: z.array(ghJob), meta: z.looseObject({ total: z.number().optional() }).optional() });

/** Greenhouse: el listado SIEMPRE sin content (las descripciones se piden por vacante, bajo demanda). */
export const greenhouse: Adapter = async (source, net) => {
  const raw = await safeGetJson(`https://boards-api.greenhouse.io/v1/boards/${slugOf(source)}/jobs`, withLimit(net, LIMITS.greenhouse));
  const r = ghSchema.safeParse(raw);
  if (!r.success) throw new NetError("Respuesta de Greenhouse con un formato inesperado", "invalid");
  const b = board(source, "greenhouse");
  const jobs = r.data.jobs.map((j) => {
    const n = fromNormalized(normalizeGreenhouse({ ...j, id: Number(j.id), content: undefined, location: { name: j.location?.name ?? undefined } } as Parameters<typeof normalizeGreenhouse>[0], b), source.careersUrl);
    return { ...n, remoteType: remoteTypeFrom({ location: j.location?.name, fallback: n.remoteType }) };
  });
  const total = r.data.meta?.total;
  // Boards EU (job-boards.eu.greenhouse.io) se leen por la misma API; la región queda para los links.
  const eu = r.data.jobs.some((j) => /\.eu\.greenhouse\.io/.test(j.absolute_url));
  return { jobs, complete: total === undefined || total === jobs.length, received: jobs.length, ...(eu ? { patch: { region: "eu" as const } } : {}) };
};

/* ---------- Lever (Postings API, US y EU, paginada) ---------- */

const leverSchema = z.array(
  z.looseObject({
    id: z.string().min(1),
    text: z.string().min(1),
    hostedUrl: z.string().url(),
    categories: z.looseObject({}).optional(),
    createdAt: z.number().optional(),
    workplaceType: z.string().optional().nullable(),
  }),
);

export const LEVER_PAGE = 100;
const LEVER_MAX_PAGES = 40;

export const lever: Adapter = async (source, net) => {
  const regions: ("us" | "eu")[] = source.region ? [source.region] : ["us", "eu"];
  let lastErr: unknown = null;
  for (const region of regions) {
    const host = region === "eu" ? "api.eu.lever.co" : "api.lever.co";
    try {
      const out: RadarPosting[] = [];
      let complete = false;
      for (let page = 0; page < LEVER_MAX_PAGES; page++) {
        const raw = await safeGetJson(`https://${host}/v0/postings/${slugOf(source)}?mode=json&skip=${page * LEVER_PAGE}&limit=${LEVER_PAGE}`, withLimit(net, LIMITS.lever));
        const r = leverSchema.safeParse(raw);
        if (!r.success) throw new NetError("Respuesta de Lever con un formato inesperado", "invalid");
        const b = board(source, "lever");
        out.push(
          ...r.data.map((p) => {
            const n = fromNormalized(normalizeLever(p as Parameters<typeof normalizeLever>[0], b), source.careersUrl);
            return { ...n, remoteType: remoteTypeFrom({ location: n.location, workplaceType: p.workplaceType, fallback: n.remoteType }) };
          }),
        );
        if (r.data.length < LEVER_PAGE) {
          complete = true;
          break;
        }
      }
      return { jobs: out, complete, received: out.length, patch: { region }, note: complete ? undefined : "Paginación incompleta" };
    } catch (err) {
      lastErr = err;
      // Un board de Lever existe en una sola región: 404 en US → probar EU.
      if (!(err instanceof NetError && err.status === 404)) throw err;
    }
  }
  throw lastErr;
};

/* ---------- Ashby (public job posting API) ---------- */

const ashbySchema = z.object({
  jobs: z.array(
    z.looseObject({
      id: z.string().optional(),
      title: z.string().min(1),
      jobUrl: z.string().url(),
      isListed: z.boolean().optional(),
      isRemote: z.boolean().optional().nullable(),
      workplaceType: z.string().optional().nullable(),
      location: z.string().optional().nullable(),
    }),
  ),
});

/** Campos que se descartan al parsear (las descripciones de un board grande son la mayor parte del peso). */
const ASHBY_DROP = new Set(["descriptionHtml", "descriptionPlain", "compensation", "address"]);

/** Ashby: guarda sólo id, título, área, equipo, ubicaciones, modalidad, fecha y link. Las descripciones, bajo demanda. */
export const ashby: Adapter = async (source, net) => {
  const res = await safeGet(`https://api.ashbyhq.com/posting-api/job-board/${slugOf(source)}`, { accept: "application/json", ...withLimit(net, LIMITS.ashby) });
  let raw: unknown;
  try {
    raw = JSON.parse(res.text, (k, v) => (ASHBY_DROP.has(k) ? undefined : v));
  } catch {
    throw new NetError("La respuesta no es JSON", "invalid", res.status);
  }
  const r = ashbySchema.safeParse(raw);
  if (!r.success) throw new NetError("Respuesta de Ashby con un formato inesperado", "invalid");
  const b = board(source, "ashby");
  // isListed=false: el empleador no quiere que aparezca en listados.
  const listed = r.data.jobs.filter((j) => j.isListed !== false);
  return {
    jobs: listed.map((j) => {
      const n = fromNormalized(normalizeAshby(j as Parameters<typeof normalizeAshby>[0], b), source.careersUrl);
      return { ...n, description: "", remoteType: remoteTypeFrom({ location: j.location, workplaceType: j.workplaceType, isRemote: j.isRemote, fallback: n.remoteType }) };
    }),
    complete: true,
    received: r.data.jobs.length,
  };
};

/* ---------- Workable (sólo si se detectó en la página: sondear cuentas inexistentes lo bloquea) ---------- */

const workableSchema = z.object({
  jobs: z.array(z.looseObject({ title: z.string().min(1), shortcode: z.string().min(1), url: z.string().optional(), city: z.string().optional().nullable(), country: z.string().optional().nullable(), telecommuting: z.boolean().optional().nullable(), published_on: z.string().optional().nullable(), department: z.string().optional().nullable() })),
});

export const workable: Adapter = async (source, net) => {
  const raw = await safeGetJson(`https://apply.workable.com/api/v1/widget/accounts/${slugOf(source)}`, withLimit(net, LIMITS.workable));
  const r = workableSchema.safeParse(raw);
  if (!r.success) throw new NetError("Respuesta de Workable con un formato inesperado", "invalid");
  const jobs = r.data.jobs.map((j) => {
    const location = clip([j.city, j.country].filter(Boolean).join(", "), 200);
    return {
      externalId: clip(j.shortcode, 120),
      title: clip(j.title, 200),
      url: httpsOr(j.url ?? `https://apply.workable.com/${source.externalBoardId}/j/${j.shortcode}/`, source.careersUrl),
      location,
      remoteType: remoteTypeFrom({ location, isRemote: j.telecommuting ?? null }),
      department: clip(j.department, 120),
      publishedAt: isoOrNull(j.published_on),
      description: "",
    };
  });
  return { jobs, complete: true, received: jobs.length };
};

/* ---------- SmartRecruiters (paginada) ---------- */

const srSchema = z.object({
  totalFound: z.number().optional(),
  content: z.array(z.looseObject({ id: z.string().min(1), name: z.string().min(1), releasedDate: z.string().optional().nullable(), location: z.looseObject({ city: z.string().optional().nullable(), country: z.string().optional().nullable(), fullLocation: z.string().optional().nullable(), remote: z.boolean().optional().nullable(), hybrid: z.boolean().optional().nullable() }).optional().nullable(), department: z.looseObject({ label: z.string().optional().nullable() }).optional().nullable() })),
});

export const smartrecruiters: Adapter = async (source, net) => {
  const out: RadarPosting[] = [];
  let total = 0;
  for (let page = 0; page < 30; page++) {
    const raw = await safeGetJson(`https://api.smartrecruiters.com/v1/companies/${slugOf(source)}/postings?limit=100&offset=${page * 100}`, withLimit(net, LIMITS.smartrecruiters));
    const r = srSchema.safeParse(raw);
    if (!r.success) throw new NetError("Respuesta de SmartRecruiters con un formato inesperado", "invalid");
    total = r.data.totalFound ?? total;
    for (const j of r.data.content) {
      const location = clip(j.location?.fullLocation ?? [j.location?.city, j.location?.country].filter(Boolean).join(", "), 200);
      out.push({
        externalId: j.id,
        title: clip(j.name, 200),
        url: `https://jobs.smartrecruiters.com/${source.externalBoardId}/${j.id}`,
        location,
        remoteType: remoteTypeFrom({ location, workplaceType: j.location?.hybrid ? "hybrid" : null, isRemote: j.location?.remote ?? null }),
        department: clip(j.department?.label, 120),
        publishedAt: isoOrNull(j.releasedDate),
        description: "",
      });
    }
    if (r.data.content.length < 100) break;
  }
  return { jobs: out, complete: !total || out.length >= total, received: out.length };
};

/* ---------- Teamtailor (RSS público del sitio de empleos, también en dominios propios) ---------- */

export const teamtailor: Adapter = async (source, net) => {
  const host = source.externalBoardId ?? "";
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) throw new NetError("Sitio de Teamtailor inválido", "invalid");
  const out: RadarPosting[] = [];
  let complete = false;
  for (let page = 0; page < 20; page++) {
    const res = await safeGet(`https://${host}/jobs.rss?per_page=100&offset=${page * 100}`, { accept: "application/rss+xml, application/xml", ...withLimit(net, LIMITS.teamtailor) });
    const $ = load(res.text, { xml: true });
    const items = $("item").toArray();
    for (const it of items) {
      const el = $(it);
      const link = el.children("link").text().trim();
      const location = clip(el.find("tt\\:location, location").map((_, x) => $(x).find("tt\\:city, city").text() || $(x).text()).get().join(" · "), 200);
      const remote = el.children("remote_status, tt\\:remote-status").text();
      out.push({
        externalId: clip(el.children("guid").text() || link, 120),
        title: clip(el.children("title").text(), 200),
        url: httpsOr(link, source.careersUrl),
        location,
        remoteType: remoteTypeFrom({ location: `${location} ${remote}` }),
        department: clip(el.find("tt\\:department, department").first().text(), 120),
        publishedAt: isoOrNull(el.children("pubDate").text()),
        description: "",
      });
    }
    if (items.length < 100) {
      complete = true;
      break;
    }
  }
  return { jobs: out.filter((j) => j.title && j.externalId), complete, received: out.length };
};

/* ---------- Recruitee ---------- */

const recruiteeSchema = z.object({
  offers: z.array(z.looseObject({ id: z.union([z.number(), z.string()]), title: z.string().min(1), careers_url: z.string().optional().nullable(), location: z.string().optional().nullable(), remote: z.boolean().optional().nullable(), hybrid: z.boolean().optional().nullable(), on_site: z.boolean().optional().nullable(), published_at: z.string().optional().nullable(), department: z.string().optional().nullable() })),
});

export const recruitee: Adapter = async (source, net) => {
  const raw = await safeGetJson(`https://${slugOf(source)}.recruitee.com/api/offers/`, withLimit(net, LIMITS.recruitee));
  const r = recruiteeSchema.safeParse(raw);
  if (!r.success) throw new NetError("Respuesta de Recruitee con un formato inesperado", "invalid");
  const jobs = r.data.offers.map((o) => ({
    externalId: String(o.id),
    title: clip(o.title, 200),
    url: httpsOr(o.careers_url ?? "", source.careersUrl),
    location: clip(o.location, 200),
    remoteType: remoteTypeFrom({ location: o.location, workplaceType: o.hybrid ? "hybrid" : o.on_site ? "onsite" : null, isRemote: o.remote ?? null }),
    department: clip(o.department, 120),
    publishedAt: isoOrNull(o.published_at),
    description: "",
  }));
  return { jobs, complete: true, received: jobs.length };
};

/* ---------- Personio (XML público) ---------- */

export const personio: Adapter = async (source, net) => {
  const slug = slugOf(source);
  const res = await safeGet(`https://${slug}.jobs.personio.de/xml`, { accept: "application/xml", ...withLimit(net, LIMITS.personio) });
  if (!/<workzag-jobs/i.test(res.text)) throw new NetError("Respuesta de Personio con un formato inesperado", "invalid");
  const $ = load(res.text, { xml: true });
  const jobs = $("position")
    .toArray()
    .map((p) => {
      const el = $(p);
      const id = el.children("id").text().trim();
      const location = clip([el.children("office").text(), ...el.find("additionalOffices office").map((_, x) => $(x).text()).get()].filter(Boolean).join(" · "), 200);
      return {
        externalId: id,
        title: clip(el.children("name").text(), 200),
        url: `https://${slug}.jobs.personio.de/job/${id}`,
        location,
        remoteType: remoteTypeFrom({ location }),
        department: clip(el.children("department").text(), 120),
        publishedAt: isoOrNull(el.children("createdAt").text()),
        description: "",
      };
    })
    .filter((j) => j.externalId && j.title);
  return { jobs, complete: true, received: jobs.length };
};

function isoOrNull(s: string | null | undefined): string | null {
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/* ---------- robots.txt ---------- */

/** true si robots.txt deja leer `path` a nuestro bot (o a "*"). Sin robots.txt (404): permitido. */
export function robotsAllows(robots: string, path: string, agent = "maruradarbot"): boolean {
  type Group = { agents: string[]; rules: { allow: boolean; path: string }[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  let lastWasAgent = false;
  for (const line of robots.split(/\r?\n/)) {
    const clean = line.replace(/#.*/, "").trim();
    const m = clean.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
    } else if ((key === "allow" || key === "disallow") && cur) {
      lastWasAgent = false;
      if (value) cur.rules.push({ allow: key === "allow", path: value });
    } else lastWasAgent = false;
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== "*" && agent.includes(a)));
  const pick = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  const rules = pick.flatMap((g) => g.rules);
  const matches = (rule: string) => {
    const re = new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$")}`);
    return re.test(path);
  };
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) if (matches(r.path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
  return best ? best.allow : true;
}

export async function robotsAllowed(pageUrl: string, net: NetOptions): Promise<boolean> {
  const u = new URL(pageUrl);
  try {
    const r = await safeGet(`${u.origin}/robots.txt`, { ...net, accept: "text/plain", maxBytes: 500_000, retries: 1 });
    return robotsAllows(r.text, u.pathname + u.search);
  } catch (err) {
    // Sin robots.txt se puede leer; si el servidor falla, no leemos (prudente).
    if (err instanceof NetError && (err.status === 404 || err.status === 410)) return true;
    return false;
  }
}

/* ---------- JSON-LD JobPosting ---------- */

type Ld = Record<string, unknown>;
const asArray = <T>(x: T | T[] | undefined | null): T[] => (x == null ? [] : Array.isArray(x) ? x : [x]);
const str = (x: unknown) => (typeof x === "string" ? x : typeof x === "number" ? String(x) : "");

function flattenLd(node: unknown, out: Ld[] = []): Ld[] {
  for (const n of asArray(node as Ld | Ld[])) {
    if (!n || typeof n !== "object") continue;
    out.push(n);
    if ((n as Ld)["@graph"]) flattenLd((n as Ld)["@graph"], out);
    if ((n as Ld).itemListElement) flattenLd(asArray((n as Ld).itemListElement as Ld[]).map((e) => (e as Ld).item ?? e), out);
  }
  return out;
}

const isJobPosting = (n: Ld) => asArray(n["@type"] as string | string[]).some((t) => t === "JobPosting");

function placeOf(n: Ld): string {
  return asArray(n.jobLocation as Ld | Ld[])
    .map((l) => {
      const a = (l?.address ?? {}) as Ld;
      return [str(a.addressLocality), str(a.addressRegion), str(a.addressCountry && typeof a.addressCountry === "object" ? (a.addressCountry as Ld).name : a.addressCountry)].filter(Boolean).join(", ");
    })
    .filter(Boolean)
    .join(" · ");
}

/** Lee los JobPosting de una página (HTML no confiable: sólo texto, nada se ejecuta). */
export function parseJsonLdJobs(html: string, pageUrl: string): RadarPosting[] {
  const $ = load(html);
  const nodes: Ld[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      flattenLd(JSON.parse($(el).text()), nodes);
    } catch {
      // bloque mal formado: se ignora
    }
  });
  const out: RadarPosting[] = [];
  const seen = new Set<string>();
  for (const n of nodes.filter(isJobPosting)) {
    const title = clip(str(n.title), 200);
    if (!title) continue;
    const ident = n.identifier as Ld | string | undefined;
    const url = httpsOr(str(n.url) ? new URL(str(n.url), pageUrl).toString() : pageUrl, pageUrl);
    const externalId = clip(typeof ident === "object" ? str(ident?.value) : str(ident), 120) || url;
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const remote = /telecommute/i.test(str(n.jobLocationType));
    out.push({
      externalId,
      title,
      url,
      location: clip(placeOf(n), 200),
      remoteType: remote ? "remoto" : "desconocido",
      department: "",
      publishedAt: str(n.datePosted) && !Number.isNaN(Date.parse(str(n.datePosted))) ? new Date(str(n.datePosted)).toISOString() : null,
      description: htmlToText(str(n.description), MAX_DESC),
    });
  }
  return out;
}

export const jsonld: Adapter = async (source, net) => {
  const url = source.resolvedUrl || source.careersUrl;
  if (!(await robotsAllowed(url, net))) throw new NetError("robots.txt no permite leer la página", "blocked");
  const page = await safeGet(url, { accept: "text/html", ...withLimit(net, LIMITS.page) });
  const jobs = parseJsonLdJobs(page.text, page.url);
  // Una página de Careers puede mostrar sólo una parte: nunca cuenta como snapshot completo.
  return { jobs, complete: false, received: jobs.length, note: "JSON-LD: lectura parcial por diseño (no cierra vacantes)" };
};

/* ---------- BambooHR (JSON público de la página de empleos) ---------- */

const bambooSchema = z.object({
  result: z.array(z.looseObject({ id: z.union([z.string(), z.number()]), jobOpeningName: z.string().min(1), departmentLabel: z.string().optional().nullable(), location: z.looseObject({ city: z.string().optional().nullable(), state: z.string().optional().nullable() }).optional().nullable(), isRemote: z.boolean().optional().nullable(), locationType: z.union([z.string(), z.number()]).optional().nullable() })),
});
/** BambooHR: locationType 0 presencial, 1 remoto, 2 híbrido. */
const BAMBOO_TYPE: Record<string, string> = { "0": "onsite", "1": "remote", "2": "hybrid" };

export const bamboohr: Adapter = async (source, net) => {
  const slug = slugOf(source);
  const raw = await safeGetJson(`https://${slug}.bamboohr.com/careers/list`, withLimit(net, LIMITS.bamboohr));
  const r = bambooSchema.safeParse(raw);
  if (!r.success) throw new NetError("Respuesta de BambooHR con un formato inesperado", "invalid");
  const jobs = r.data.result.map((o) => {
    const location = clip([o.location?.city, o.location?.state].filter(Boolean).join(", "), 200);
    return {
      externalId: String(o.id),
      title: clip(o.jobOpeningName, 200),
      url: `https://${slug}.bamboohr.com/careers/${o.id}`,
      location,
      remoteType: remoteTypeFrom({ location, workplaceType: o.locationType != null ? BAMBOO_TYPE[String(o.locationType)] ?? null : null, isRemote: o.isRemote ?? null }),
      department: clip(o.departmentLabel, 120),
      publishedAt: null,
      description: "",
    };
  });
  return { jobs, complete: true, received: jobs.length };
};

/* ---------- Workday (API pública del sitio de empleos, de a 20) ---------- */

const workdayPage = z.object({
  total: z.number().int().nonnegative().optional(),
  jobPostings: z.array(z.looseObject({ title: z.string().min(1), externalPath: z.string().min(2), locationsText: z.string().optional().nullable(), bulletFields: z.array(z.string()).optional().nullable() })),
});
const WORKDAY_PAGE = 20;
const WORKDAY_MAX_PAGES = 150;

/** boardId «tenant.wdN/sitio» → host, tenant y sitio. */
export function workdayParts(boardId: string): { host: string; tenant: string; site: string } | null {
  const m = boardId.match(/^([a-z0-9-]+)\.(wd\d{1,3})\/([A-Za-z0-9_-]{1,80})$/);
  return m ? { host: `${m[1]}.${m[2]}.myworkdayjobs.com`, tenant: m[1], site: m[3] } : null;
}

export const workday: Adapter = async (source, net) => {
  const w = workdayParts(source.externalBoardId ?? "");
  if (!w) throw new NetError("Falta el sitio de Workday", "invalid");
  const api = `https://${w.host}/wday/cxs/${w.tenant}/${w.site}/jobs`;
  const out: RadarPosting[] = [];
  let total = 0;
  let complete = false;
  const headers = { Origin: `https://${w.host}`, Referer: `https://${w.host}/${w.site}`, "Accept-Language": "en-US" };
  const pause = net.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  for (let page = 0; page < WORKDAY_MAX_PAGES; page++) {
    // Workday limita a quien pide rápido: medio segundo entre páginas.
    if (page) await pause(500);
    const raw = await safeGetJson(api, { ...withLimit(net, LIMITS.workday), headers, jsonBody: { appliedFacets: {}, limit: WORKDAY_PAGE, offset: page * WORKDAY_PAGE, searchText: "" } });
    const r = workdayPage.safeParse(raw);
    if (!r.success) throw new NetError("Respuesta de Workday con un formato inesperado", "invalid");
    // Workday informa el total sólo en la primera página.
    if (page === 0) total = r.data.total ?? 0;
    for (const j of r.data.jobPostings) {
      const location = clip(j.locationsText, 200);
      out.push({
        externalId: clip(j.bulletFields?.[0] || j.externalPath.split("_").pop() || j.externalPath, 120),
        title: clip(j.title, 200),
        url: `https://${w.host}/${w.site}${j.externalPath.startsWith("/") ? "" : "/"}${j.externalPath}`,
        location,
        remoteType: remoteTypeFrom({ location }),
        department: "",
        publishedAt: null,
        description: "",
      });
    }
    if (r.data.jobPostings.length < WORKDAY_PAGE || out.length >= total) {
      complete = true;
      break;
    }
  }
  return { jobs: out.filter((j) => j.title && j.externalId), complete, received: out.length };
};

/* ---------- Google Careers (búsqueda pública de google.com/about/careers: Google, DeepMind…) ---------- */

export const GOOGLE_CAREERS_RESULTS = "https://www.google.com/about/careers/applications/jobs/results";
const GOOGLE_PARAMS = ["company", "q", "location", "target_level", "employment_type", "degree", "skills", "has_remote", "sort_by"] as const;

/**
 * Link de una búsqueda de Google Careers → filtros canónicos («company=DeepMind»), o null si no es una búsqueda.
 * Se quedan sólo los filtros (nada de utm ni page): el robots.txt de Google no deja paginar los resultados,
 * así que cada fuente es una búsqueda filtrada de la que se lee la primera página.
 */
export function googleCareersQuery(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  const path = u.pathname.replace(/\/+$/, "");
  const ok = ((host === "www.google.com" || host === "google.com") && path === "/about/careers/applications/jobs/results") || (host === "careers.google.com" && path === "/jobs/results");
  if (!ok) return null;
  const out = new URLSearchParams();
  for (const k of GOOGLE_PARAMS) {
    for (const v of u.searchParams.getAll(k)) {
      const t = v.trim();
      if (t && t.length <= 100) out.append(k, t);
    }
  }
  if (!out.has("company") && !out.has("q")) return null;
  out.sort();
  return out.toString();
}

const GOOGLE_MORE = /^\s*;?\s*\+\s*\d+\s+more\s*$/i;

/** Tarjetas de la página de resultados (HTML no confiable: sólo texto). `total` sale de «Showing 1 to 20 of 142». */
export function parseGoogleCareers(html: string, pageUrl: string): { jobs: RadarPosting[]; total: number | null } {
  const $ = load(html);
  let base = pageUrl;
  const declared = $("base[href]").attr("href");
  if (declared) {
    try {
      base = new URL(declared, pageUrl).toString();
    } catch {
      // <base> inválida: se usa la URL de la página
    }
  }
  const jobs: RadarPosting[] = [];
  const seen = new Set<string>();
  $('a[href*="jobs/results/"]').each((_, a) => {
    const href = $(a).attr("href") ?? "";
    const m = href.match(/jobs\/results\/(\d{6,})/);
    if (!m || seen.has(m[1])) return;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      return;
    }
    if (url.protocol !== "https:" || !/(^|\.)google\.com$/.test(url.hostname)) return;
    url.search = "";
    url.hash = "";
    const card = $(a).closest("li");
    const title = clip(card.find("h3").first().text() || ($(a).attr("aria-label") ?? "").replace(/^learn more about\s+/i, ""), 200);
    if (!title) return;
    // Ubicaciones: los textos junto al ícono «place» («Mountain View, CA, USA», «; London, UK», sin los «+2 more»).
    const place = card.find("i").filter((_, i) => $(i).text().trim() === "place").first().parent();
    const location = clip(
      place
        .children("span")
        .map((_, s) => $(s).text())
        .get()
        .filter((t) => !GOOGLE_MORE.test(t))
        .join("")
        .replace(/^\s*;\s*/, ""),
      200,
    );
    seen.add(m[1]);
    jobs.push({ externalId: m[1], title, url: url.toString(), location, remoteType: remoteTypeFrom({ location }), department: "", publishedAt: null, description: "" });
  });
  const shown = html.match(/Showing\s+[\d,.]+\s+to\s+[\d,.]+\s+of\s+([\d,.]+)/i);
  const total = shown ? Number(shown[1].replace(/[,.]/g, "")) : NaN;
  return { jobs, total: Number.isFinite(total) ? total : null };
}

/** Lee la primera página de la búsqueda, ordenada por fecha (las más nuevas). Completa sólo si entran todas. */
export const googlecareers: Adapter = async (source, net) => {
  const q = googleCareersQuery(`${GOOGLE_CAREERS_RESULTS}?${source.externalBoardId ?? ""}`);
  if (!q) throw new NetError("Búsqueda de Google Careers inválida", "invalid");
  const params = new URLSearchParams(q);
  if (!params.has("sort_by")) params.set("sort_by", "date");
  const url = `${GOOGLE_CAREERS_RESULTS}?${params.toString()}`;
  if (!(await robotsAllowed(url, net))) throw new NetError("robots.txt no permite leer la página", "blocked");
  const page = await safeGet(url, { accept: "text/html", headers: { "Accept-Language": "en-US,en;q=0.8" }, ...withLimit(net, LIMITS.googlecareers) });
  const { jobs, total } = parseGoogleCareers(page.text, page.url);
  if (!jobs.length && total === null) throw new NetError("Google Careers respondió sin la lista de búsquedas", "invalid");
  const complete = total !== null && jobs.length >= total;
  return {
    jobs,
    complete,
    received: jobs.length,
    note: complete ? undefined : `Google Careers muestra ${jobs.length} de ${total ?? "?"} por página y no deja leer las siguientes: se toman las más nuevas (no cierra vacantes). Para cubrir más, agregá búsquedas con filtros (área o ubicación).`,
  };
};

const GOOGLE_SECTIONS = /^(minimum qualifications|preferred qualifications|about the job|responsibilities)\b/i;

/** Texto del aviso en la página de detalle de Google Careers: requisitos, «About the job» y responsabilidades. */
export function googleCareersDescription(html: string): string {
  const $ = load(html);
  const parts: string[] = [];
  const seen = new Set<unknown>();
  $("h2, h3, h4").each((_, h) => {
    // En el listado los requisitos van dentro de cada tarjeta (<li>); en el detalle, no.
    if (!GOOGLE_SECTIONS.test($(h).text().trim()) || $(h).closest("li").length) return;
    const sec = $(h).parent();
    const el = sec.get(0);
    if (!el || seen.has(el)) return;
    seen.add(el);
    parts.push(htmlToText(sec.html() ?? "", MAX_DESC));
  });
  return parts.join("\n\n").slice(0, MAX_DESC);
}

/* ---------- Página de empleos con las búsquedas embebidas en su JavaScript (talent.deepseek.com) ---------- */

const embeddedJob = z.looseObject({
  id: z.union([z.string().min(1), z.number()]),
  title: z.string().min(1),
  functionName: z.string().optional().nullable(),
  department: z.string().optional().nullable(),
  locations: z.array(z.string()).optional().nullable(),
  location: z.string().optional().nullable(),
  descriptionHtml: z.string().optional().nullable(),
  description: z.string().optional().nullable(),
  detailUrl: z.string().optional().nullable(),
  url: z.string().optional().nullable(),
});
const embeddedSchema = z.looseObject({ total: z.union([z.string(), z.number()]).optional().nullable(), jobs: z.array(embeddedJob).min(1).max(5000) });
export type EmbeddedDoc = z.infer<typeof embeddedSchema>;

/** Contenido de un literal de string de JavaScript ('…' o "…"), con sus escapes resueltos. */
export function unescapeJsString(s: string): string {
  const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0", "\n": "", "\r\n": "" };
  return s.replace(/\\(u\{[0-9a-fA-F]{1,6}\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (_, c: string) => {
    if (c.startsWith("u{")) return String.fromCodePoint(parseInt(c.slice(2, -1), 16));
    if (c[0] === "u" && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    if (c[0] === "x" && c.length === 3) return String.fromCharCode(parseInt(c.slice(1), 16));
    return simple[c] ?? c;
  });
}

function jobsDoc(raw: string): EmbeddedDoc | null {
  if (!/"jobs"\s*:\s*\[/.test(raw)) return null;
  try {
    const r = embeddedSchema.safeParse(JSON.parse(raw));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}

const JSON_PARSE_LITERAL = /JSON\.parse\(\s*(['"])((?:\\[\s\S]|(?!\1)[^\\])*)\1\s*\)/g;

/** Busca en un código (HTML o JS) un `JSON.parse('{… "jobs": [ … ] …}')` con búsquedas. Se queda con el más grande. */
export function embeddedJobsIn(code: string): EmbeddedDoc | null {
  let best: EmbeddedDoc | null = null;
  for (const m of code.matchAll(JSON_PARSE_LITERAL)) {
    if (!m[2].includes("jobs")) continue;
    let doc: EmbeddedDoc | null = null;
    try {
      doc = jobsDoc(unescapeJsString(m[2]));
    } catch {
      doc = null;
    }
    if (doc && (!best || doc.jobs.length > best.jobs.length)) best = doc;
  }
  return best;
}

const MAX_SCRIPTS = 3;

/**
 * Búsquedas embebidas en una página que se arma en el navegador: bloques `application/json`, `JSON.parse('…')`
 * en el HTML y, si no, en hasta 3 scripts del mismo sitio. Nada se ejecuta: sólo se lee texto.
 */
export async function findEmbeddedJobs(html: string, pageUrl: string, net: NetOptions): Promise<{ doc: EmbeddedDoc; from: string } | null> {
  const $ = load(html);
  for (const el of $('script[type="application/json"]').toArray()) {
    const d = jobsDoc($(el).text());
    if (d) return { doc: d, from: pageUrl };
  }
  const inline = embeddedJobsIn(html);
  if (inline) return { doc: inline, from: pageUrl };
  const host = new URL(pageUrl).hostname;
  const srcs = [...new Set($("script[src]").toArray().map((el) => $(el).attr("src") ?? ""))]
    .map((s) => {
      try {
        return new URL(s, pageUrl);
      } catch {
        return null;
      }
    })
    .filter((u): u is URL => !!u && u.protocol === "https:" && u.hostname === host)
    .slice(0, MAX_SCRIPTS);
  for (const u of srcs) {
    try {
      const r = await safeGet(u.toString(), { accept: "application/javascript, text/javascript, */*", ...withLimit(net, LIMITS.script), retries: 1 });
      const d = embeddedJobsIn(r.text);
      if (d) return { doc: d, from: u.toString() };
    } catch {
      // script que no se pudo leer: se prueba el siguiente
    }
  }
  return null;
}

/** Página casi vacía que se arma con JavaScript (SPA): la única en la que vale la pena mirar los scripts. */
export function looksLikeAppShell(html: string): boolean {
  const $ = load(html);
  $("script, style, noscript").remove();
  return $("body").text().replace(/\s+/g, " ").trim().length < 3000 && /<script[^>]+src=/i.test(html);
}

export function fromEmbedded(doc: EmbeddedDoc, pageUrl: string): RadarPosting[] {
  const seen = new Set<string>();
  const out: RadarPosting[] = [];
  for (const j of doc.jobs) {
    const id = clip(String(j.id), 120);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const location = clip((j.locations ?? []).filter(Boolean).join(" · ") || j.location || "", 200);
    let url = pageUrl;
    const link = j.detailUrl || j.url;
    if (link) {
      try {
        const u = new URL(link, pageUrl);
        if (u.protocol === "https:") url = u.toString();
      } catch {
        // link inválido: queda la página de empleos
      }
    }
    out.push({ externalId: id, title: clip(j.title, 200), url, location, remoteType: remoteTypeFrom({ location }), department: clip(j.functionName ?? j.department, 120), publishedAt: null, description: htmlToText(j.descriptionHtml ?? j.description ?? "", MAX_DESC) });
  }
  return out;
}

export const embedded: Adapter = async (source, net) => {
  const url = source.resolvedUrl || source.careersUrl;
  if (!(await robotsAllowed(url, net))) throw new NetError("robots.txt no permite leer la página", "blocked");
  const page = await safeGet(url, { accept: "text/html", ...withLimit(net, LIMITS.page) });
  const found = await findEmbeddedJobs(page.text, page.url, net);
  if (!found) throw new NetError("La página ya no trae las búsquedas en su código", "invalid");
  const jobs = fromEmbedded(found.doc, page.url);
  const total = Number(found.doc.total);
  // Completa sólo si la página informa cuántas hay y vinieron todas (así puede cerrar las que ya no están).
  const complete = Number.isFinite(total) && total > 0 && jobs.length >= total;
  return { jobs, complete, received: jobs.length, note: complete ? undefined : "Búsquedas leídas del código de la página: lectura parcial (no cierra vacantes)" };
};

export const ADAPTERS: Partial<Record<SourceProvider, Adapter>> = { greenhouse, lever, ashby, workable, smartrecruiters, teamtailor, recruitee, personio, bamboohr, workday, jsonld, googlecareers, embedded };

/* ---------- Descripción bajo demanda (al evaluar o analizar una vacante) ---------- */

const robotsCache = new Map<string, { at: number; ok: boolean }>();
async function robotsOk(url: string, net: NetOptions): Promise<boolean> {
  const origin = new URL(url).origin;
  const hit = robotsCache.get(origin);
  if (hit && Date.now() - hit.at < 3_600_000) return hit.ok;
  const ok = await robotsAllowed(url, net);
  robotsCache.set(origin, { at: Date.now(), ok });
  return ok;
}

/**
 * Texto de UNA vacante. Greenhouse y Lever por su API; Ashby y el resto, del JSON-LD de la página del aviso
 * (si robots.txt lo permite). Devuelve "" si no se pudo: la vacante queda sin descripción, nunca inventada.
 */
export async function fetchDescription(source: Pick<CompanySource, "provider" | "externalBoardId" | "region">, job: { externalId: string; url: string }, net: NetOptions = {}): Promise<string> {
  const lim = withLimit(net, LIMITS.detail);
  try {
    if (source.provider === "greenhouse" && source.externalBoardId && /^\d+$/.test(job.externalId)) {
      const raw = (await safeGetJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(source.externalBoardId)}/jobs/${job.externalId}`, lim)) as { content?: string };
      return htmlToText(raw?.content ?? "", MAX_DESC);
    }
    if (source.provider === "lever" && source.externalBoardId) {
      const host = source.region === "eu" ? "api.eu.lever.co" : "api.lever.co";
      const raw = (await safeGetJson(`https://${host}/v0/postings/${encodeURIComponent(source.externalBoardId)}/${encodeURIComponent(job.externalId)}?mode=json`, lim)) as { descriptionPlain?: string; lists?: { text?: string; content?: string }[] };
      const lists = (raw?.lists ?? []).map((l) => `${l.text ?? ""}\n${htmlToText(l.content, 2000)}`).join("\n");
      return [raw?.descriptionPlain ?? "", lists].filter(Boolean).join("\n\n").slice(0, MAX_DESC);
    }
    if (source.provider === "workday" && source.externalBoardId) {
      const w = workdayParts(source.externalBoardId);
      const path = w ? new URL(job.url).pathname.replace(new RegExp(`^/${w.site}`), "") : "";
      if (w && path.startsWith("/job/")) {
        const raw = (await safeGetJson(`https://${w.host}/wday/cxs/${w.tenant}/${w.site}${path}`, lim)) as { jobPostingInfo?: { jobDescription?: string } };
        return htmlToText(raw?.jobPostingInfo?.jobDescription ?? "", MAX_DESC);
      }
      return "";
    }
    if (source.provider === "bamboohr" && source.externalBoardId && /^\d+$/.test(job.externalId)) {
      const raw = (await safeGetJson(`https://${encodeURIComponent(source.externalBoardId)}.bamboohr.com/careers/${job.externalId}/detail`, lim)) as { result?: { jobOpening?: { description?: string } } };
      return htmlToText(raw?.result?.jobOpening?.description ?? "", MAX_DESC);
    }
    if (!/^https:\/\//.test(job.url) || !(await robotsOk(job.url, net))) return "";
    if (source.provider === "googlecareers") {
      if (!/^https:\/\/(www\.)?google\.com\/about\/careers\/applications\/jobs\/results\/\d+/.test(job.url)) return "";
      const page = await safeGet(job.url, { accept: "text/html", headers: { "Accept-Language": "en-US,en;q=0.8" }, ...lim });
      return googleCareersDescription(page.text);
    }
    const page = await safeGet(job.url, { accept: "text/html", ...lim });
    return parseJsonLdJobs(page.text, page.url)[0]?.description ?? "";
  } catch {
    return "";
  }
}
