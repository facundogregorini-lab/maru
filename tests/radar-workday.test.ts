import { describe, expect, it } from "vitest";
import { fetchDescription, workday, workdayParts } from "@/lib/radar/sources/adapters";
import { atsFromUrl, atsInHtml, unsupportedAts, workdayBoardUrl } from "@/lib/radar/sources/resolve";
import { safeGetJson, type FetchLike } from "@/lib/radar/sources/net";
import type { CompanySource } from "@/lib/radar/types";

/** Workday: casos reales de Axiom Space (212 vacantes) y Firefly Aerospace (161), 30/11/2026. */

const posting = (i: number) => ({ title: `Engineer ${i}`, externalPath: `/job/Houston/Engineer-${i}_JR${100000 + i}`, locationsText: i % 5 === 0 ? "Remote - US" : "Houston", postedOn: "Posted Today", bulletFields: [`JR${100000 + i}`] });

function workdayNet(total: number) {
  const bodies: { offset: number; limit: number }[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    if (url === "https://axiomspace.wd5.myworkdayjobs.com/wday/cxs/axiomspace/External_Career_Site/jobs") {
      expect(init.method).toBe("POST");
      const b = JSON.parse(String(init.body)) as { offset: number; limit: number };
      bodies.push(b);
      const n = Math.max(0, Math.min(b.limit, total - b.offset));
      // Como Workday: el total viene sólo en la primera página.
      return Response.json({ ...(b.offset === 0 ? { total } : {}), jobPostings: Array.from({ length: n }, (_, k) => posting(b.offset + k)) });
    }
    if (url.startsWith("https://axiomspace.wd5.myworkdayjobs.com/wday/cxs/axiomspace/External_Career_Site/job/")) return Response.json({ jobPostingInfo: { jobDescription: "<p>OVERVIEW</p><p>Axiom Space is a human space exploration company.</p>" } });
    return new Response("", { status: 404 });
  };
  return { net: { fetchImpl, resolve: async () => ["93.184.216.34"], sleep: async () => {} }, bodies };
}
const src = { id: "s", companyId: "c", provider: "workday", careersUrl: "https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site", externalBoardId: "axiomspace.wd5/External_Career_Site" } as CompanySource;

describe("Workday", () => {
  it("reconoce el sitio en links, scripts y con idioma en la ruta", () => {
    expect(atsFromUrl("https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site")).toEqual({ provider: "workday", boardId: "axiomspace.wd5/External_Career_Site" });
    expect(atsFromUrl("https://fireflyspace.wd115.myworkdayjobs.com/Firefly/userHome")).toEqual({ provider: "workday", boardId: "fireflyspace.wd115/Firefly" });
    expect(atsFromUrl("https://acme.wd1.myworkdayjobs.com/en-US/External/job/Austin/X_R1")).toEqual({ provider: "workday", boardId: "acme.wd1/External" });
    expect(atsInHtml('<a href="https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site">Open roles</a>', "https://axiomspace.com/careers")).toMatchObject({ provider: "workday" });
    expect(unsupportedAts('<a href="https://acme.wd5.myworkdayjobs.com/x">x</a>')).toBeNull();
    expect(workdayBoardUrl("axiomspace.wd5/External_Career_Site")).toBe("https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site");
    expect(workdayParts("mal")).toBeNull();
  });

  it("pagina de a 20 hasta el total (212 en 11 pedidos) y arma links y modalidad", async () => {
    const { net, bodies } = workdayNet(212);
    const r = await workday(src, net);
    expect(r).toMatchObject({ received: 212, complete: true });
    expect(bodies.map((b) => b.offset)).toEqual(Array.from({ length: 11 }, (_, i) => i * 20));
    expect(r.jobs[0]).toMatchObject({ externalId: "JR100000", url: "https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site/job/Houston/Engineer-0_JR100000", remoteType: "remoto" });
    expect(r.jobs[1].location).toBe("Houston");
  });

  it("trae la descripción bajo demanda por la API del aviso", async () => {
    const { net } = workdayNet(1);
    const d = await fetchDescription(src, { externalId: "JR100001", url: "https://axiomspace.wd5.myworkdayjobs.com/External_Career_Site/job/Houston/Engineer-1_JR100001" }, net);
    expect(d).toContain("human space exploration");
  });

  it("el POST no sigue redirecciones", async () => {
    const fetchImpl: FetchLike = async () => new Response("", { status: 302, headers: { location: "https://evil.example/" } });
    await expect(safeGetJson("https://acme.wd1.myworkdayjobs.com/wday/cxs/acme/x/jobs", { fetchImpl, resolve: async () => ["93.184.216.34"], jsonBody: {}, retries: 0 })).rejects.toThrow(/Redirección/);
  });
});
