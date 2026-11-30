import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { applyEditorialPatches, editorialFields, writingIssues } from "@/lib/writing";

const { parse } = vi.hoisted(() => ({ parse: vi.fn() }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { beta = { messages: { parse } }; } }));
const { askStructured } = await import("@/lib/claude");
const response = (data: unknown) => ({ parsed_output: data, stop_reason: "end_turn" });
const original = "Quiero potenciar las consultas con SQL para preparar los reportes de ventas de 12 clientes.";
const clean = "Quiero usar SQL para preparar los reportes de ventas de 12 clientes y revisar las consultas.";
const schema = z.object({ texto: z.string(), empresa: z.string(), segundos: z.number() });
const draft = { texto: original, empresa: "Innovación S.A.", segundos: 30 };
const opts = { system: "Redactá un guion en español de 30 segundos.", content: [{ type: "text" as const, text: "Perfil ficticio: SQL y reportes para 12 clientes." }], schema, effort: "low" as const, editorialPaths: ["texto"] };

beforeEach(() => parse.mockReset());

describe("Slop Monstruo en español", () => {
  it("detecta las frases que el checker en inglés dejaba pasar", () => {
    const issues = writingIssues("No es sólo una herramienta, es un viaje revolucionario para potenciar tu carrera.");
    expect(issues.some((issue) => issue.category === "construcciones")).toBe(true);
    expect(issues.some((issue) => issue.category === "vocabulario")).toBe(true);
  });
  it("no trata cifras reales ni nombres de herramientas como prueba inventada", () => {
    expect(writingIssues("Preparé reportes para 12 clientes con SQL, Python y Power BI.")).toEqual([]);
    expect(writingIssues("La potencia del motor se mide en vatios.")).toEqual([]);
  });
  it("selecciona sólo prosa declarada; deja intactos empresa, números y datos copiados", () => {
    const value = { ...draft, bloques: [{ texto: original, nombre: "Transformación digital", segundos: 20 }] };
    const fields = editorialFields(value, ["bloques.*.texto"]);
    const result = applyEditorialPatches(value, fields, [{ path: "bloques.0.texto", text: clean }, { path: "empresa", text: "Otra empresa" }, { path: "bloques.0.segundos", text: "90" }]);
    expect(result).toEqual({ ...value, bloques: [{ ...value.bloques[0], texto: clean }] });
    expect(value.bloques[0].texto).toBe(original);
  });
  it.each([
    clean.replace("12", "120"),
    clean.replace("SQL", "Python"),
    `${clean} En https://inventado.example.`,
    "Quiero usar SQL.",
  ])("rechaza cambios de cifras, herramientas, links y recortes de contenido: %s", (text) => {
    expect(applyEditorialPatches(draft, editorialFields(draft, ["texto"]), [{ path: "texto", text }])).toEqual(draft);
  });
  it("conserva datos pendientes y rechaza paths duplicados", () => {
    const data = { texto: "Quiero potenciar los reportes. Pendiente de confirmar: disponibilidad para comenzar." };
    const fields = editorialFields(data, ["texto"]);
    expect(applyEditorialPatches(data, fields, [{ path: "texto", text: "Quiero mejorar los reportes. Tengo disponibilidad para comenzar en el puesto." }])).toEqual(data);
    const changes = [{ path: "texto", text: clean }, { path: "texto", text: clean }];
    expect(applyEditorialPatches(draft, editorialFields(draft, ["texto"]), changes)).toEqual(draft);
  });
});

describe("generación central", () => {
  it("aplica la política a cualquier generación y no agrega llamadas a textos sin señales", async () => {
    parse.mockResolvedValueOnce(response({ ...draft, texto: clean }));
    expect(await askStructured(opts)).toEqual({ ...draft, texto: clean });
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0][0].system).toContain("CRITERIO EDITORIAL DE MARU");
  });
  it("revisa sólo los fragmentos marcados y conserva el esquema y datos del guion", async () => {
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ patches: [{ path: "texto", text: clean }] }));
    expect(await askStructured(opts)).toEqual({ ...draft, texto: clean });
    expect(parse).toHaveBeenCalledTimes(2);
    const review = parse.mock.calls[1][0];
    expect(review.messages[0].content).not.toContain("Perfil ficticio");
    expect(review.messages[0].content).not.toContain("Innovación S.A.");
    expect(parse.mock.calls[1][1]).toEqual({ timeout: 12000, maxRetries: 0 });
  });
  it("si la revisión falla devuelve la generación válida sin un bucle de reintentos", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    parse.mockResolvedValueOnce(response(draft)).mockRejectedValueOnce(new Error("timeout"));
    expect(await askStructured(opts)).toEqual(draft);
    expect(parse).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledWith("MARU_EDITORIAL_REVIEW_UNAVAILABLE");
    warn.mockRestore();
  });
  it("no acepta una revisión incompleta ni parches que rompan las restricciones del esquema", async () => {
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce({ parsed_output: { patches: [{ path: "texto", text: clean }] }, stop_reason: "max_tokens" });
    expect(await askStructured(opts)).toEqual(draft);
    const strict = schema.extend({ texto: z.string().max(original.length) });
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ patches: [{ path: "texto", text: clean }] }));
    expect(await askStructured({ ...opts, schema: strict })).toEqual(draft);
  });
  it("la extracción copia el original sin corrección editorial", async () => {
    parse.mockResolvedValueOnce(response(draft));
    expect(await askStructured({ ...opts, verbatim: true })).toEqual(draft);
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0][0].system).not.toContain("CRITERIO EDITORIAL DE MARU");
  });
  it("la extensión permite revisar una respuesta redactada y conserva valores de selección", async () => {
    const formSchema = z.object({ campos: z.array(z.object({ valor: z.string(), revisar: z.boolean() })) });
    const form = { campos: [{ valor: "Innovación", revisar: false }, { valor: original, revisar: true }] };
    parse.mockResolvedValueOnce(response(form)).mockResolvedValueOnce(response({ patches: [{ path: "campos.1.valor", text: clean }, { path: "campos.0.valor", text: "Otra" }] }));
    const result = await askStructured({ ...opts, schema: formSchema, editorialPaths: (value) => value.campos.flatMap((field, i) => field.revisar ? [`campos.${i}.valor`] : []) });
    expect(result.campos).toEqual([{ valor: "Innovación", revisar: false }, { valor: clean, revisar: true }]);
  });
});

describe("modelo por tarea", () => {
  it("usa Haiku por defecto y también para la revisión editorial", async () => {
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ patches: [] }));
    await askStructured(opts);
    expect(parse.mock.calls[0][0].model).toBe("claude-haiku-5-5");
    expect(parse.mock.calls[1][0].model).toBe("claude-haiku-5-5");
  });
  it("usa Sonnet para la redacción principal y Haiku para la revisión editorial", async () => {
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ patches: [] }));
    await askStructured({ ...opts, nivel: "redaccion" });
    expect(parse.mock.calls[0][0]).toMatchObject({ model: "claude-sonnet-5-5", fallbacks: "default" });
    expect(parse.mock.calls[1][0].model).toBe("claude-haiku-5-5");
    expect(parse.mock.calls[1][0].fallbacks).toBeUndefined();
  });
  it("ignora la variable global vieja ANTHROPIC_MODEL", async () => {
    vi.stubEnv("ANTHROPIC_MODEL", "claude-opus-5-5");
    parse.mockResolvedValueOnce(response(draft)).mockResolvedValueOnce(response({ patches: [] }));
    await askStructured(opts);
    expect(parse.mock.calls[0][0].model).toBe("claude-haiku-5-5");
    vi.unstubAllEnvs();
  });
});

describe("registro de uso", () => {
  it("registra modelo, tokens y costo estimado, sin contenido", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    parse
      .mockResolvedValueOnce({ ...response(draft), model: "claude-sonnet-5-5", usage: { input_tokens: 10000, output_tokens: 2000 } })
      .mockResolvedValueOnce({ ...response({ patches: [] }), model: "claude-haiku-5-5", usage: { input_tokens: 1000, output_tokens: 500 } });
    await askStructured({ ...opts, nivel: "redaccion" });
    const lines = info.mock.calls.map((c) => String(c[0]));
    expect(lines[0]).toBe('MARU_IA_USO {"model":"claude-sonnet-5-5","etapa":"borrador","entrada":10000,"salida":2000,"usd":0.04}');
    expect(lines[1]).toBe('MARU_IA_USO {"model":"claude-haiku-5-5","etapa":"editorial","entrada":1000,"salida":500,"usd":0.00035}');
    expect(lines.join("")).not.toContain("SQL");
    info.mockRestore();
  });
});

describe("modelo según el plan de la cuenta", () => {
  it("con plan usa Opus en el borrador y en la revisión editorial; sin plan, el modelo económico", async () => {
    const { withPlanModel } = await import("@/lib/planModel");
    parse.mockResolvedValueOnce(response({ texto: original, empresa: "X", segundos: 30 })).mockResolvedValueOnce(response({ patches: [] }));
    await withPlanModel(true, () => askStructured({ ...opts, nivel: "redaccion" }));
    expect(parse.mock.calls.map((c) => c[0].model)).toEqual(["claude-opus-5-5", "claude-opus-5-5"]);
    parse.mockReset();
    parse.mockResolvedValueOnce(response({ texto: original, empresa: "X", segundos: 30 })).mockResolvedValueOnce(response({ patches: [] }));
    await withPlanModel(false, () => askStructured({ ...opts, nivel: "redaccion" }));
    expect(parse.mock.calls.map((c) => c[0].model)).toEqual(["claude-sonnet-5-5", "claude-haiku-5-5"]);
  });
  it("ANTHROPIC_MODEL_PLAN=off lo apaga y ANTHROPIC_MODEL_PLAN cambia el modelo", async () => {
    const { withPlanModel, usingPlanModel, planModel } = await import("@/lib/planModel");
    vi.stubEnv("ANTHROPIC_MODEL_PLAN", "off");
    expect(await withPlanModel(true, async () => usingPlanModel())).toBe(false);
    vi.stubEnv("ANTHROPIC_MODEL_PLAN", "claude-sonnet-5-5");
    expect(await withPlanModel(true, async () => usingPlanModel() && planModel())).toBe("claude-sonnet-5-5");
    vi.unstubAllEnvs();
    expect(usingPlanModel()).toBe(false);
  });
});
