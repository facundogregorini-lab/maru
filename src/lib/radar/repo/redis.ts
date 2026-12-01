import { compareAndSetJson, deleteKeys, getManyJson, pipeline, pushRecent, readRecent, setIfAbsent, setJson, setMembers, setRemove } from "../../db";
import type { Company, CompanySource, DiscoveryDoc, ImportRun, JobOpening, MatchesDoc, MonitoringRun, NotificationsDoc, OutboxDoc, PilotJob, RadarSettings, SourceJobsDoc, TargetsDoc } from "../types";
import type { RadarRepos } from "./types";

/** Implementación sobre Upstash. Esquema en docs/radar/ADR-001-persistencia.md. */

export const NS = "maru:radar:v1";
export const keys = {
  company: (id: string) => `${NS}:company:${id}`,
  companies: () => `${NS}:companies`,
  sources: (companyId: string) => `${NS}:sources:${companyId}`,
  targets: (uid: string) => `${NS}:u:${uid}:targets`,
  settings: (uid: string) => `${NS}:u:${uid}:settings`,
  pilot: (uid: string) => `${NS}:u:${uid}:pilot`,
  imports: (uid: string) => `${NS}:u:${uid}:imports`,
  jobs: (sourceId: string) => `${NS}:jobs:${sourceId}`,
  jobsPage: (sourceId: string, page: number) => `${NS}:jobs:${sourceId}:p:${page}`,
  jobDesc: (jobId: string) => `${NS}:jobdesc:${jobId}`,
  runs: () => `${NS}:runs`,
  sourceRuns: (sourceId: string) => `${NS}:source-runs:${sourceId}`,
  lease: (key: string) => `${NS}:lease:${key}`,
  followed: () => `${NS}:followed`,
  matches: (uid: string, companyId: string) => `${NS}:u:${uid}:matches:${companyId}`,
  followers: (companyId: string) => `${NS}:followers:${companyId}`,
  users: () => `${NS}:users`,
  notifications: (uid: string) => `${NS}:u:${uid}:notifications`,
  outbox: (uid: string) => `${NS}:u:${uid}:outbox`,
  discovery: (uid: string) => `${NS}:u:${uid}:discovery`,
  contact: (uid: string) => `${NS}:u:${uid}:contact`,
};

const CHUNK = 200;
async function mget<T>(ks: string[]): Promise<(T | null)[]> {
  const out: (T | null)[] = [];
  for (let i = 0; i < ks.length; i += CHUNK) out.push(...(await getManyJson<T>(ks.slice(i, i + CHUNK))));
  return out;
}

/*
 * Índice de vacantes por fuente, paginado (desde el 01/12/2026). Antes `jobs:<sourceId>` guardaba todas las vacantes
 * de la fuente en un solo valor; con fuentes de miles de avisos (SpaceX ~3.300) y cientos de empresas, la lectura de
 * Oportunidades pasó los 10 MB por pedido de Upstash. Ahora `jobs:<sourceId>` es un encabezado chico
 * ({ v: 2, pages }) y las vacantes van en `jobs:<sourceId>:p:<n>`, de a JOBS_PER_PAGE (~200 KB cada página).
 * El formato viejo se sigue leyendo y se migra la próxima vez que se guarda la fuente.
 */
export const JOBS_PER_PAGE = 300;
/** Páginas por pedido al leer: ~20 × 200 KB, lejos de los 10 MB. */
const PAGES_PER_READ = 20;
type JobsHead = Omit<SourceJobsDoc, "jobs"> & { v: 2; pages: number; count: number };
type StoredJobsHead = JobsHead | SourceJobsDoc;
const isPaged = (h: StoredJobsHead): h is JobsHead => (h as JobsHead).v === 2;

async function readJobIndexes(ids: string[]): Promise<(SourceJobsDoc | null)[]> {
  // Encabezados de a 50: un índice viejo (todavía sin migrar) puede pesar varios MB.
  const heads: (StoredJobsHead | null)[] = [];
  for (let i = 0; i < ids.length; i += 50) heads.push(...(await getManyJson<StoredJobsHead>(ids.slice(i, i + 50).map(keys.jobs))));
  const pageKeys: string[] = [];
  heads.forEach((h, i) => {
    if (h && isPaged(h)) for (let p = 0; p < h.pages; p++) pageKeys.push(keys.jobsPage(ids[i], p));
  });
  const pages = new Map<string, Record<string, JobOpening>>();
  for (let i = 0; i < pageKeys.length; i += PAGES_PER_READ) {
    const part = pageKeys.slice(i, i + PAGES_PER_READ);
    (await getManyJson<Record<string, JobOpening>>(part)).forEach((v, k) => v && pages.set(part[k], v));
  }
  return heads.map((h, i) => {
    if (!h) return null;
    if (!isPaged(h)) return h;
    const jobs: Record<string, JobOpening> = {};
    for (let p = 0; p < h.pages; p++) Object.assign(jobs, pages.get(keys.jobsPage(ids[i], p)) ?? {});
    return { sourceId: h.sourceId, updatedAt: h.updatedAt, ...(h.pendingDrop !== undefined ? { pendingDrop: h.pendingDrop } : {}), jobs };
  });
}

async function writeJobIndex(doc: SourceJobsDoc): Promise<void> {
  const [prev] = await getManyJson<StoredJobsHead>([keys.jobs(doc.sourceId)]).catch(() => [null]);
  const entries = Object.entries(doc.jobs);
  const pageCount = Math.ceil(entries.length / JOBS_PER_PAGE);
  const head: JobsHead = { sourceId: doc.sourceId, updatedAt: doc.updatedAt, ...(doc.pendingDrop !== undefined ? { pendingDrop: doc.pendingDrop } : {}), v: 2, pages: pageCount, count: entries.length };
  const cmds: (string | number)[][] = [];
  for (let p = 0; p < pageCount; p++) cmds.push(["SET", keys.jobsPage(doc.sourceId, p), JSON.stringify(Object.fromEntries(entries.slice(p * JOBS_PER_PAGE, (p + 1) * JOBS_PER_PAGE)))]);
  // Las páginas primero y el encabezado al final: quien lee a mitad de camino ve el índice anterior entero.
  cmds.push(["SET", keys.jobs(doc.sourceId), JSON.stringify(head)]);
  const stale = prev && isPaged(prev) ? Array.from({ length: Math.max(0, prev.pages - pageCount) }, (_, k) => keys.jobsPage(doc.sourceId, pageCount + k)) : [];
  if (stale.length) cmds.push(["DEL", ...stale]);
  await pipeline(cmds);
}

const emptyTargets = (): TargetsDoc => ({ items: {}, updatedAt: 0 });

const one = async <T>(key: string): Promise<T | null> => (await getManyJson<T>([key]))[0];

export const redisRepos: RadarRepos = {
  followers: {
    async add(companyId, uid) {
      await pipeline([["SADD", keys.followers(companyId), uid], ["SADD", keys.users(), uid]]);
    },
    remove: (companyId, uid) => setRemove(keys.followers(companyId), uid),
    of: (companyId) => setMembers(keys.followers(companyId)),
    users: () => setMembers(keys.users()),
  },
  user: {
    notifications: async (uid) => (await one<NotificationsDoc>(keys.notifications(uid))) ?? { items: [], updatedAt: 0 },
    saveNotifications: (uid, doc) => setJson(keys.notifications(uid), doc),
    outbox: async (uid) => (await one<OutboxDoc>(keys.outbox(uid))) ?? { items: {}, updatedAt: 0 },
    saveOutbox: (uid, doc) => setJson(keys.outbox(uid), doc),
    discovery: async (uid) => (await one<DiscoveryDoc>(keys.discovery(uid))) ?? { rejected: {}, accepted: {}, week: null, suggestions: [] },
    saveDiscovery: (uid, doc) => setJson(keys.discovery(uid), doc),
    contact: (uid) => one<string>(keys.contact(uid)),
    async setContact(uid, email) {
      if (email) await setJson(keys.contact(uid), email);
      else await deleteKeys([keys.contact(uid)]);
    },
  },
  matches: {
    readMany: (uid, companyIds) => mget<MatchesDoc>(companyIds.map((c) => keys.matches(uid, c))),
    write: (uid, doc) => setJson(keys.matches(uid, doc.companyId), doc),
  },
  jobs: {
    readIndexes: readJobIndexes,
    writeIndex: writeJobIndex,
    async writeDescriptions(byJobId) {
      const entries = Object.entries(byJobId);
      // De a 50 (≤ 200 KB por pedido a Upstash).
      for (let i = 0; i < entries.length; i += 50) await pipeline(entries.slice(i, i + 50).map(([id, text]) => ["SET", keys.jobDesc(id), JSON.stringify(text)]));
    },
    readDescriptions: (ids) => mget<string>(ids.map(keys.jobDesc)),
    async readDescription(jobId) {
      const [d] = await getManyJson<string>([keys.jobDesc(jobId)]);
      return d;
    },
  },
  runs: {
    async add(run) {
      const slim = { ...run };
      await pushRecent(keys.runs(), slim, 200);
      for (const item of run.items) await pushRecent(keys.sourceRuns(item.sourceId), { ...run, items: [item] }, 20);
    },
    recent: (limit = 20) => readRecent<MonitoringRun>(keys.runs(), limit),
    forSource: (sourceId) => readRecent<MonitoringRun>(keys.sourceRuns(sourceId), 20),
  },
  leases: {
    acquire: (key, owner, ttlMs) => setIfAbsent(keys.lease(key), owner, ttlMs),
    release: (key) => deleteKeys([keys.lease(key)]),
  },
  followed: {
    async add(ids) {
      if (ids.length) await pipeline([["SADD", keys.followed(), ...ids]]);
    },
    all: () => setMembers(keys.followed()),
  },
  companies: {
    async all() {
      const ids = await setMembers(keys.companies());
      return (await mget<Company>(ids.map(keys.company))).filter((c): c is Company => !!c);
    },
    getMany: (ids) => mget<Company>(ids.map(keys.company)),
    async saveMany(companies) {
      for (let i = 0; i < companies.length; i += CHUNK) {
        const part = companies.slice(i, i + CHUNK);
        await pipeline([...part.map((c) => ["SET", keys.company(c.id), JSON.stringify(c)]), ["SADD", keys.companies(), ...part.map((c) => c.id)]]);
      }
    },
  },
  sources: {
    async forCompanies(ids) {
      const lists = await mget<CompanySource[]>(ids.map(keys.sources));
      return Object.fromEntries(ids.map((id, i) => [id, lists[i] ?? []]));
    },
    async saveMany(byCompany) {
      const entries = Object.entries(byCompany);
      for (let i = 0; i < entries.length; i += CHUNK) {
        await pipeline(entries.slice(i, i + CHUNK).map(([id, list]) => ["SET", keys.sources(id), JSON.stringify(list)]));
      }
    },
  },
  targets: {
    async read(uid) {
      const [doc] = await getManyJson<TargetsDoc>([keys.targets(uid)]);
      return doc ?? emptyTargets();
    },
    async update(uid, fn) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = await this.read(uid);
        const out = fn(structuredClone(current));
        if (!out) return null;
        const next = { ...out.doc, updatedAt: Math.max(Date.now(), current.updatedAt + 1) };
        const { ok } = await compareAndSetJson(keys.targets(uid), current.updatedAt, next);
        if (ok) return out.result;
      }
      throw new Error("No pudimos guardar: hubo cambios al mismo tiempo. Probá de nuevo.");
    },
  },
  settings: {
    async read(uid) {
      const [s] = await getManyJson<RadarSettings>([keys.settings(uid)]);
      return s;
    },
    write: (uid, s) => setJson(keys.settings(uid), s),
  },
  pilot: {
    async list(uid) {
      const [list] = await getManyJson<PilotJob[]>([keys.pilot(uid)]);
      return list ?? [];
    },
    replace: (uid, jobs) => setJson(keys.pilot(uid), jobs),
  },
  imports: {
    list: (uid) => readRecent<ImportRun>(keys.imports(uid), 20),
    add: (uid, run) => pushRecent(keys.imports(uid), run, 20),
  },
};
