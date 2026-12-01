import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** «Investigar a fondo» (búsqueda web, en segundo plano) y «Buscar más» en Explorar. */

const create = vi.fn();
const parse = vi.fn();
vi.mock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { create, parse } }; } }));

const { resetMemoryDb } = await import("@/lib/db");
const research = await import("@/lib/radar/research");

const input = { sector: "Espacio", prompt: "empresas de exploración espacial con oficinas en Argentina", examples: ["Satellogic"], exclude: ["Satellogic", "satellogic.com"] };
const usage = { input_tokens: 1000, output_tokens: 500, server_tool_use: { web_search_requests: 4 } };

beforeEach(() => {
  resetMemoryDb();
  create.mockReset();
  parse.mockReset();
});
afterEach(() => vi.unstubAllEnvs());

describe("investigador con búsqueda web", () => {
  it("usa la búsqueda web con tope, sigue después de pause_turn y devuelve el informe", async () => {
    create
      .mockResolvedValueOnce({ stop_reason: "pause_turn", content: [{ type: "text", text: "EMPRESA: INVAP | " }], usage, model: "claude-opus-5-5" })
      .mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "DOMINIO: invap.com.ar" }], usage, model: "claude-opus-5-5" });
    const steps: string[] = [];
    const text = await research.defaultResearcher(input, async (s) => void steps.push(s));
    expect(text).toBe("EMPRESA: INVAP | DOMINIO: invap.com.ar");
    const first = create.mock.calls[0][0];
    // Tope de costo (01/12/2026): Sonnet, 6 búsquedas por tramo y salida de hasta 8.000 tokens.
    expect(first.model).toBe("claude-sonnet-5-5");
    expect(first.max_tokens).toBe(8000);
    expect(first.tools).toEqual([{ type: "web_search_20260209", name: "web_search", max_uses: 6 }]);
    expect(first.messages[0].content).toContain("<excluir>");
    // El segundo tramo reenvía lo que el servidor ya hizo, sin un «continuá» extra.
    expect(create.mock.calls[1][0].messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    expect(steps.at(-1)).toBe("Ordenando lo que encontró…");
  });

  it("como mucho dos tramos aunque siga pausando", async () => {
    create.mockResolvedValue({ stop_reason: "pause_turn", content: [], usage, model: "claude-opus-5-5" });
    await research.defaultResearcher(input, async () => {});
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("un rechazo termina la investigación con un mensaje claro", async () => {
    const job = research.newJob(input);
    const out = await research.runResearch("u1", job, input, { researcher: async () => { throw new Error("REFUSAL"); } });
    expect(out).toMatchObject({ status: "error", error: "No pudimos hacer esta investigación. Probá contarlo de otra manera." });
  });
});

describe("resultado", () => {
  it("pasa el informe a datos con Haiku, sin las que ya sigue, con fuentes https", async () => {
    parse.mockResolvedValueOnce({
      stop_reason: "end_turn",
      parsed_output: {
        empresas: [
          { nombre: "INVAP", dominio: "https://www.invap.com.ar", sede: "Bariloche, Argentina", descripcion: "Satélites y radares.", motivo: "Sede en Argentina.", verificado: true, fuentes: ["https://www.invap.com.ar/contacto", "javascript:alert(1)"] },
          { nombre: "Satellogic", dominio: "satellogic.com", sede: null, descripcion: "x", motivo: "x", verificado: true, fuentes: [] },
        ],
      },
      usage: { input_tokens: 10, output_tokens: 10 },
    });
    const job = research.newJob(input);
    const out = await research.runResearch("u1", job, input, { researcher: async () => "informe" });
    expect(out.status).toBe("done");
    expect(out.results).toEqual([{ name: "INVAP", domain: "invap.com.ar", headquarters: "Bariloche, Argentina", description: "Satélites y radares.", reason: "Sede en Argentina.", verified: true, sources: ["https://www.invap.com.ar/contacto"] }]);
    expect(parse.mock.calls[0][0].model).toBe("claude-haiku-5-5");
    expect(await research.readResearch("u1")).toMatchObject({ id: job.id, status: "done" });
  });

  it("una investigación colgada más de 6 minutos deja empezar otra", () => {
    const job = research.newJob(input, new Date("2026-12-01T10:00:00Z"));
    expect(research.isStuck(job, Date.parse("2026-12-01T10:03:00Z"))).toBe(false);
    expect(research.isStuck(job, Date.parse("2026-12-01T10:07:00Z"))).toBe(true);
  });
});

const { createSessionToken, SESSION_COOKIE } = await import("@/lib/auth");

describe("rutas", () => {
  const req = (email: string, body?: unknown) =>
    new Request("https://maru.test/api/radar/empresas/investigar", { method: body ? "POST" : "GET", headers: { cookie: `${SESSION_COOKIE}=${createSessionToken(email)}`, "content-type": "application/json", origin: "https://maru.test" }, body: body ? JSON.stringify(body) : undefined });

  it("la investigación a fondo es de los planes", async () => {
    vi.stubEnv("RADAR_ENABLED", "true");
    const { POST } = await import("@/app/api/radar/empresas/investigar/route");
    const r = await POST(req("gratis@example.com", { prompt: "empresas espaciales en Argentina" }));
    expect(r.status).toBe(402);
    expect(await r.json()).toMatchObject({ code: "PLAN_REQUIRED" });
  });

  it("«Buscar más» no repite las que ya se mostraron", async () => {
    vi.stubEnv("RADAR_ENABLED", "true");
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-test");
    parse.mockResolvedValueOnce({ stop_reason: "end_turn", parsed_output: { empresas: [{ nombre: "INVAP", dominio: "invap.com.ar", sede: null, descripcion: "x", motivo: "x" }, { nombre: "VENG", dominio: "veng.com.ar", sede: null, descripcion: "y", motivo: "y" }] }, usage: { input_tokens: 1, output_tokens: 1 } });
    parse.mockResolvedValue({ stop_reason: "end_turn", parsed_output: { patches: [] }, usage: { input_tokens: 1, output_tokens: 1 } });
    const { POST } = await import("@/app/api/radar/empresas/explorar/route");
    const r = await POST(new Request("https://maru.test/api/radar/empresas/explorar", { method: "POST", headers: { cookie: `${SESSION_COOKIE}=${createSessionToken("facu@example.com")}`, "content-type": "application/json", origin: "https://maru.test" }, body: JSON.stringify({ sector: "Espacio", prompt: "espaciales en Argentina", skip: ["INVAP", "invap.com.ar"] }) }));
    const body = await r.json();
    expect(body.results.map((h: { name: string }) => h.name)).toEqual(["VENG"]);
    expect(parse.mock.calls[0][0].messages[0].content[0].text).toContain("INVAP");
  });
});
