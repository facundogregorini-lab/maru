import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as OPPS } from "@/app/api/radar/oportunidades/route";
import { SESSION_COOKIE, createSessionToken } from "@/lib/auth";
import { DbError, MAX_PAYLOAD_BYTES, UPSTASH_LIMIT_BYTES, dbStats, getManyJson, pipeline, resetMemoryDb, setJson } from "@/lib/db";
import { PAGE_MAX_JOBS } from "@/lib/radar/pageList";
import { radarRepos } from "@/lib/radar/repo";
import { JOBS_PER_PAGE, keys } from "@/lib/radar/repo/redis";
import { detectedOpportunities, follow } from "@/lib/radar/service";
import { applySnapshot } from "@/lib/radar/sources/ingest";
import type { SourceJobsDoc } from "@/lib/radar/types";
import { userId } from "@/lib/sync/server";

/**
 * Radar con muchas empresas y una fuente enorme (pedido del dueño, 01/12/2026): 400 empresas seguidas, una con
 * 10.000 avisos. Ningún pedido a la base pasa 8 MB, ninguna respuesta pasa los 10 MB de Upstash y Oportunidades carga.
 */

const EMAIL = "escala@example.com";
const cookie = { cookie: `${SESSION_COOKIE}=${createSessionToken(EMAIL)}` };

function snapshot(n: number, prefix: string) {
  return {
    jobs: Array.from({ length: n }, (_, i) => ({
      externalId: `${prefix}-${i}`,
      title: i % 3 ? `Software Engineer ${i}, Propulsion Systems` : `Head of Growth ${i}`,
      url: `https://boards.greenhouse.io/${prefix}/jobs/${1000000 + i}?gh_src=careers-page`,
      location: i % 2 ? "Hawthorne, CA, United States" : "Remote, Global",
      remoteType: (i % 2 ? "presencial" : "remoto") as "presencial" | "remoto",
      department: "Engineering",
      publishedAt: null,
      description: "",
    })),
    complete: true,
    received: n,
  };
}

async function seedCompany(uid: string, i: number, jobs: number) {
  const v = await follow(uid, { create: { name: `Empresa ${i}`, careersUrl: `https://job-boards.greenhouse.io/empresa${i}` }, priority: i % 5 === 0 ? "P1" : "P2" });
  const src = v.sources[0];
  const res = applySnapshot(null, snapshot(jobs, `empresa${i}`), { sourceId: src.id, companyId: v.company.id, now: new Date("2026-12-01T12:00:00Z") });
  return { sourceId: src.id, doc: res.doc };
}

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
  vi.stubEnv("RADAR_ALLOWLIST", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("radar a escala", () => {
  it("400 empresas (una con 10.000 avisos): ningún pedido pasa 8 MB y Oportunidades responde 200", async () => {
    const uid = userId(EMAIL);
    const big = await seedCompany(uid, 0, 10_000);
    await radarRepos().jobs.writeIndex(big.doc);
    for (let i = 1; i < 400; i++) await radarRepos().jobs.writeIndex((await seedCompany(uid, i, 40)).doc);

    // La fuente grande quedó en páginas.
    const [head] = await getManyJson<{ v: number; pages: number; count: number }>([keys.jobs(big.sourceId)]);
    expect(head).toMatchObject({ v: 2, pages: Math.ceil(10_000 / JOBS_PER_PAGE), count: 10_000 });

    const r = await detectedOpportunities(uid);
    expect(r.partial).toBe(false);
    expect(r.jobs).toHaveLength(10_000 + 399 * 40);

    const res = await OPPS(new Request("http://localhost/api/radar/oportunidades", { headers: cookie }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.jobs.length).toBe(PAGE_MAX_JOBS);
    expect(body.totalOpen).toBe(10_000 + 399 * 40);
    expect(body.omitted).toBe(body.totalOpen - PAGE_MAX_JOBS);
    // Primero las de empresas P1 (sin match todavía).
    expect(body.jobs.every((j: { priority: string }) => j.priority === "P1")).toBe(true);
    expect(body.jobs[0].history).toBeUndefined();

    expect(dbStats.maxRequestBytes).toBeLessThan(MAX_PAYLOAD_BYTES);
    expect(dbStats.maxResponseBytes).toBeLessThan(MAX_PAYLOAD_BYTES);
  }, 120_000);

  it("lee el formato viejo (todo en una clave) aunque varias juntas pasen 10 MB, y lo migra al guardar", async () => {
    const uid = userId(EMAIL);
    const olds: { sourceId: string; doc: SourceJobsDoc }[] = [];
    for (let i = 0; i < 6; i++) olds.push(await seedCompany(uid, i, 3_000));
    // Como lo guardaba la versión anterior: el índice entero en `jobs:<sourceId>` (~2,5 MB cada uno).
    for (const o of olds) await setJson(keys.jobs(o.sourceId), o.doc);

    const docs = await radarRepos().jobs.readIndexes(olds.map((o) => o.sourceId));
    expect(docs.map((d) => Object.keys(d!.jobs).length)).toEqual(olds.map(() => 3_000));
    // Juntas pasaban los 10 MB: el MGET se partió solo y cada respuesta quedó dentro del límite.
    expect(dbStats.maxResponseBytes).toBeLessThan(UPSTASH_LIMIT_BYTES);

    // Al guardar se migra; si la fuente achica, las páginas sobrantes se borran.
    const first = olds[0];
    await radarRepos().jobs.writeIndex(first.doc);
    const [migrated] = await getManyJson<{ v: number; pages: number }>([keys.jobs(first.sourceId)]);
    expect(migrated).toMatchObject({ v: 2, pages: 10 });
    const fewer = { ...first.doc, jobs: Object.fromEntries(Object.entries(first.doc.jobs).slice(0, 500)) };
    await radarRepos().jobs.writeIndex(fewer);
    const [after] = await radarRepos().jobs.readIndexes([first.sourceId]);
    expect(Object.keys(after!.jobs)).toHaveLength(500);
    const leftovers = await getManyJson(Array.from({ length: 10 }, (_, p) => keys.jobsPage(first.sourceId, p)));
    expect(leftovers.filter(Boolean)).toHaveLength(2);
  }, 120_000);

  it("un valor de más de 8 MB no se manda: error claro con la clave y el tamaño", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(pipeline([["SET", "maru:prueba:enorme", "x".repeat(MAX_PAYLOAD_BYTES + 10)]])).rejects.toBeInstanceOf(DbError);
    expect(err.mock.calls[0][0]).toMatch(/MARU_DB_PAYLOAD_TOO_LARGE .*maru:prueba:enorme/);
  });

  it("muchos comandos que juntos pasan 8 MB van en varios viajes", async () => {
    const value = "y".repeat(1024 * 1024);
    await pipeline(Array.from({ length: 12 }, (_, i) => ["SET", `maru:prueba:${i}`, value]));
    expect(dbStats.maxRequestBytes).toBeLessThan(MAX_PAYLOAD_BYTES);
    const [last] = await pipeline([["GET", "maru:prueba:11"]]);
    expect(last).toBe(value);
  });
});
