import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import { discoverSource, enrichCompany, type Suggester } from "@/lib/radar/enrich";
import { bamboohr, fetchDescription } from "@/lib/radar/sources/adapters";
import { probeBoards } from "@/lib/radar/sources/resolve";
import { setRadarNet } from "@/lib/radar/sources/worker";
import type { FetchLike, NetOptions } from "@/lib/radar/sources/net";
import { discoverMissing, follow } from "@/lib/radar/service";
import { radarRepos } from "@/lib/radar/repo";
import type { CompanySource } from "@/lib/radar/types";
import { userId } from "@/lib/sync/server";

/** Casos reales del 30/11/2026: empresas espaciales de Argentina agregadas desde «Explorar». */

function net(routes: Record<string, () => Response>): NetOptions & { calls: string[] } {
  const calls: string[] = [];
  const fetchImpl: FetchLike = async (url) => {
    calls.push(url);
    const k = Object.keys(routes).sort((a, b) => b.length - a.length).find((r) => url === r || url.startsWith(`${r}?`) || url.startsWith(`${r}/`));
    return k ? routes[k]() : new Response("", { status: 404 });
  };
  return { fetchImpl, resolve: async () => ["93.184.216.34"], sleep: async () => {}, calls };
}
const html = (body: string, title = "") => () => new Response(`<html><head><title>${title}</title></head><body>${body}</body></html>`, { headers: { "content-type": "text/html" } });

const BAMBOO_LIST = {
  meta: { totalCount: 3 },
  result: [
    { id: "554", jobOpeningName: "Hardware Design Engineer", departmentLabel: "RDO", location: { city: "Buenos Aires", state: "Argentina" }, isRemote: null, locationType: "2" },
    { id: "575", jobOpeningName: "Mechanical Systems Engineer", departmentLabel: "RDO", location: { city: "Argentina, Uruguay", state: null }, isRemote: null, locationType: "0" },
    { id: "580", jobOpeningName: "Data Engineer", departmentLabel: "Software", location: { city: null, state: null }, isRemote: true, locationType: "1" },
  ],
};

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("BambooHR (Satellogic)", () => {
  const src = { id: "s", companyId: "c", provider: "bamboohr", careersUrl: "https://satellogic.bamboohr.com/careers", externalBoardId: "satellogic" } as CompanySource;

  it("lee el listado público con modalidad y área", async () => {
    const r = await bamboohr(src, net({ "https://satellogic.bamboohr.com/careers/list": () => Response.json(BAMBOO_LIST) }));
    expect(r.received).toBe(3);
    expect(r.jobs.map((j) => [j.externalId, j.remoteType, j.department, j.url])).toEqual([
      ["554", "hibrido", "RDO", "https://satellogic.bamboohr.com/careers/554"],
      ["575", "presencial", "RDO", "https://satellogic.bamboohr.com/careers/575"],
      ["580", "remoto", "Software", "https://satellogic.bamboohr.com/careers/580"],
    ]);
  });

  it("trae la descripción bajo demanda", async () => {
    const n = net({ "https://satellogic.bamboohr.com/careers/554/detail": () => Response.json({ result: { jobOpening: { description: "<p>Diseñar placas para satélites de observación.</p>" } } }) });
    expect(await fetchDescription(src, { externalId: "554", url: "" }, n)).toContain("Diseñar placas");
  });

  it("se detecta desde la página de Careers y se encuentra sondeando por el nombre", async () => {
    const n = net({
      "https://satellogic.com/careers": html('<a href="https://satellogic.bamboohr.com/jobs/">Ver búsquedas</a>', "Careers | Satellogic"),
      "https://satellogic.bamboohr.com/careers/list": () => Response.json(BAMBOO_LIST),
    });
    expect(await discoverSource({ id: "c", name: "Satellogic", canonicalDomain: "satellogic.com" }, n)).toMatchObject({ provider: "bamboohr", externalBoardId: "satellogic", status: "pending" });
  });
});

describe("sondeo sin falsos positivos", () => {
  it("innova.space no toma el Personio «innova» (es otra empresa, en Milán)", async () => {
    const n = net({ "https://innova.jobs.personio.de/xml": () => new Response('<?xml version="1.0"?><workzag-jobs><position><id>1</id><office>Milano</office><name>SEO</name></position></workzag-jobs>') });
    expect(await probeBoards("Innova Space", ["https://innova.space"], n)).toBeNull();
    expect(n.calls.some((c) => c.includes("personio"))).toBe(false);
  });

  it("el board con el nombre entero de la empresa sí se acepta", async () => {
    const n = net({ "https://innovaspace.jobs.personio.de/xml": () => new Response('<?xml version="1.0"?><workzag-jobs><position><id>1</id><office>Mar del Plata</office><name>Ingeniería</name></position></workzag-jobs>') });
    expect(await probeBoards("Innova Space", ["https://innovaspace.com"], n)).toEqual({ provider: "personio", boardId: "innovaspace" });
  });
});

describe("Careers sin ATS público (ARSAT, INVAP)", () => {
  it("registra la página de empleos para revisión manual, con el motivo", async () => {
    const n = net({ "https://arsat.com.ar/careers": html("<h1>Trabajá con nosotros</h1><p>Envianos tu CV.</p>", "ARSAT") });
    const s = await discoverSource({ id: "c", name: "ARSAT", canonicalDomain: "arsat.com.ar" }, n);
    expect(s).toMatchObject({ provider: "careers", status: "manual", careersUrl: "https://arsat.com.ar/careers" });
    expect(s?.statusNote).toMatch(/ATS|avisos/);
  });

  it("encuentra la página de empleos enlazada desde la home (INVAP: «Trabajar en INVAP»)", async () => {
    const n = net({
      "https://invap.com.ar": html('<a href="https://www.invap.com.ar/invap-anuncio-los-trabajos-finalistas-de-la-4ta-edicion-del-concurso-nacional-de-tesis-de-ingenieria/">Concurso</a><a href="https://www.invap.com.ar/personas-y-organizacion/trabajar-en-invap/">Trabajar en INVAP</a>', "INVAP"),
      "https://invap.com.ar/careers": () => new Response("", { status: 404 }),
      "https://invap.com.ar/jobs": () => new Response("", { status: 404 }),
      "https://www.invap.com.ar/personas-y-organizacion/trabajar-en-invap": html("<h1>Trabajar en INVAP</h1><p>Cargá tu CV.</p>", "Trabajar en INVAP"),
    });
    const s = await discoverSource({ id: "c", name: "INVAP", canonicalDomain: "invap.com.ar" }, n);
    expect(s).toMatchObject({ status: "manual", careersUrl: "https://www.invap.com.ar/personas-y-organizacion/trabajar-en-invap/" });
    expect(n.calls.some((u) => u.includes("concurso"))).toBe(false);
  });

  it("si no hay ninguna página de empleos, no inventa una fuente", async () => {
    expect(await discoverSource({ id: "c", name: "INVAP", canonicalDomain: "invap.com.ar" }, net({}))).toBeNull();
  });

  it("al completar la ficha deja Careers, sede y región aunque no haya ATS", async () => {
    const id = (await follow(userId("facu@example.com"), { create: { name: "ARSAT", domain: "arsat.com.ar" }, priority: "P2" })).company.id;
    const suggester: Suggester = async () => ({ dominio: "arsat.com.ar", careers: null, sede: "Benavídez, Buenos Aires, Argentina", etapa: "Pública", empleados: "1000-5000", descripcion: "Satélites y telecomunicaciones.", sectores: ["Aeroespacial"], areas: ["Ingeniería"], esConocida: true });
    const n = net({ "https://arsat.com.ar": html("", "ARSAT - Empresa Argentina de Soluciones Satelitales"), "https://arsat.com.ar/careers": html("<h1>Trabajá con nosotros</h1>", "ARSAT") });
    const r = await enrichCompany(id, { suggester, net: n });
    expect(r.company).toMatchObject({ region: "LatAm", employeeBand: "1000-5000", headquarters: "Benavídez, Buenos Aires, Argentina" });
    expect(r.sources).toEqual([expect.objectContaining({ provider: "careers", status: "manual" })]);
    expect(r.filled).toEqual(expect.arrayContaining(["fuente", "región"]));
  });
});

describe("worker con discover", () => {
  it("busca fuente para las empresas sin una que se pueda leer y completa la región", async () => {
    setRadarNet(net({ "https://arsat.com.ar/careers": html("<h1>Trabajá con nosotros</h1>", "ARSAT") }));
    const v = await follow(userId("facu@example.com"), { create: { name: "ARSAT", domain: "arsat.com.ar" }, priority: "P2" });
    const [c] = await radarRepos().companies.getMany([v.company.id]);
    await radarRepos().companies.saveMany([{ ...c!, headquarters: "Benavídez, Argentina", estimated: ["headquarters"] }]);
    const out = await discoverMissing([v.company.id]);
    expect(out).toEqual([{ companyId: v.company.id, provider: "careers", status: "manual" }]);
    const [after] = await radarRepos().companies.getMany([v.company.id]);
    expect(after).toMatchObject({ region: "LatAm", estimated: ["headquarters", "region"] });
    setRadarNet({});
  });
});
