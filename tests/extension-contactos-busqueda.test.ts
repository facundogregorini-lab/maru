import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

// El motor de la búsqueda de contactos (0.8.2) con un Chrome de mentira: pestañas, scripting, storage y fetch.
const exportJs = readFileSync(new URL("../extension/contactos-export.js", import.meta.url), "utf8");
const busquedaJs = readFileSync(new URL("../extension/contactos-busqueda.js", import.meta.url), "utf8");

type Json = Record<string, unknown>;
type Set = Json & { estado?: string; contactos?: Json[]; progreso?: Json | null; fichasFaltan?: string[]; reintento?: string; stats?: Json };
type Motor = { buscar(key: string, modo?: string, donde?: object): Promise<{ ok?: boolean; running?: boolean }> };

const perfil = (slug: string) => `https://www.linkedin.com/in/${slug}/`;
const CARDS: Record<string, { url: string; texto: string }[]> = {
  primer_grado: [{ url: perfil("ana"), texto: "Ana · 1.er · Marketing at Acme" }],
  liderazgo: [{ url: perfil("lider"), texto: "Lía · 2.º · Head of Growth at Acme" }],
  equipo: [{ url: perfil("par"), texto: "Pablo · 2.º · Growth Analyst at Acme" }],
  recruiting: [{ url: perfil("reclu"), texto: "Rita · 2.º · Recruiter at Acme" }],
};
const ficha = (url: string, grupo: string, extra: Json = {}) => ({ url, nombre: url.split("/")[4], grupo, rol: "equipo", nota: "n", mensaje: "m", ...extra });

function crear({ fichasFallan = 0, perfilFalla = false, decideFalla = false, lentas = [] as string[], login = "" } = {}) {
  const store: Json = {
    contactSets: [{ key: "k", estado: "nuevo", page: { url: "https://acme.com/job", title: "Growth", text: "Growth en Acme" } }],
  };
  const calls: { path: string; body: Json; stream?: boolean }[] = [];
  let fallasReferidos = fichasFallan;
  let nextTab = 10;
  const tabs = new Map<number, { id: number; url: string; status: string }>();
  let maxTabs = 0;
  const clone = <T>(v: T): T => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const chrome = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: clone(store[k]) }),
        set: async (o: Json) => Object.assign(store, clone(o)),
      },
    },
    permissions: { contains: async () => true },
    runtime: { getManifest: () => ({ version: "0.8.2" }) },
    tabs: {
      create: async ({ url }: { url: string }) => {
        const t = { id: nextTab++, url, status: "complete" };
        tabs.set(t.id, t);
        maxTabs = Math.max(maxTabs, tabs.size);
        return t;
      },
      update: async (id: number, { url }: { url?: string }) => {
        const t = tabs.get(id);
        if (!t) throw new Error("No tab");
        if (url) t.url = url;
        return t;
      },
      get: async (id: number) => {
        const t = tabs.get(id);
        if (!t) throw new Error("No tab");
        return t;
      },
      remove: async (id: number) => void tabs.delete(id),
    },
    scripting: {
      executeScript: async ({ target, func, args }: { target: { tabId: number }; func?: unknown; args?: [string, unknown[]] }) => {
        if (!func) return [];
        const url = tabs.get(target.tabId)!.url;
        // Una página lenta termina de leerse después que las que se abrieron más tarde.
        if (lentas.some((l) => url.includes(l))) await new Promise((r) => setTimeout(r, 30));
        if (!tabs.has(target.tabId)) throw new Error("No tab");
        if (login && url.includes(login)) return [{ result: { login: true } }];
        const [name] = args!;
        if (name === "readCompanySearch") return [{ result: { url: "https://www.linkedin.com/company/acme/" } }];
        if (name === "readCompanyId") return [{ result: { id: "123" } }];
        if (name === "readPosts") return [{ result: { posts: [{ texto: "Estamos contratando en Growth" }] } }];
        if (name === "readProfile") {
          if (perfilFalla && url.includes("lider")) throw new Error("Frame removed");
          return [{ result: { texto: `Perfil de ${url}` } }];
        }
        if (name === "readSearch") {
          const tipo = decodeURIComponent(url.split("tipo=")[1] || "");
          return [{ result: { cards: CARDS[tipo] || [] } }];
        }
        return [{ result: {} }];
      },
    },
  };
  const fetch = async (u: string, init: { body: string; headers: Record<string, string> }) => {
    const path = new URL(u).pathname;
    const body = JSON.parse(init.body);
    calls.push({ path, body, stream: init.headers["X-Maru-Stream"] === "1" });
    // Con la respuesta en camino (0.8.2), el estado HTTP siempre es 200 y el error viaja en el cuerpo.
    const json = (status: number, data: unknown) =>
      init.headers["X-Maru-Stream"] === "1" && status >= 400
        ? { ok: true, status: 200, json: async () => ({ ...(data as Json), httpStatus: status }) }
        : { ok: status < 400, status, json: async () => data };
    if (path.endsWith("/plan")) {
      return json(200, {
        vacante: { empresa: "Acme", puesto: "Growth" },
        remaining: 4,
        limit: 5,
        busquedas: Object.keys(CARDS).map((tipo) => ({ tipo, url: `https://www.linkedin.com/search/results/people/?tipo=${tipo}` })),
        posts: [{ url: "https://www.linkedin.com/search/results/content/?q=growth" }],
      });
    }
    if (path.endsWith("/preseleccion")) return json(200, { validas: body.tarjetas, abrir: [perfil("lider"), perfil("reclu")] });
    if (path.endsWith("/fichas")) {
      if (body.parte === "decide" && decideFalla) return json(500, { error: "La IA tardó demasiado." });
      if (body.parte === "referidos" && fallasReferidos > 0) {
        fallasReferidos--;
        return json(500, { error: "La IA tardó demasiado." });
      }
      const contactos =
        body.parte === "decide"
          ? [ficha(perfil("lider"), "decide"), ficha(perfil("reclu"), "recruiting")]
          : [ficha(perfil("ana"), "en_empresa", { conoce: [{ url: perfil("lider"), nombre: "Lía" }] }), ficha(perfil("par"), "pares")];
      return json(200, { contexto: { antiguedad: body.parte, posts: "", caminos: `caminos ${body.parte}`, orden_notas: "" }, contactos, promptVersion: "v" });
    }
    return json(404, {});
  };
  const sandbox: Json = {
    chrome,
    fetch,
    URL,
    crypto: { randomUUID: () => "uuid" },
    console: { error() {}, warn() {}, log() {} },
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    setInterval: () => 0,
    clearInterval: () => {},
  };
  sandbox.self = sandbox;
  vm.runInNewContext(exportJs, sandbox);
  vm.runInNewContext(busquedaJs, sandbox);
  const motor = sandbox.MARU_BUSQUEDA as Motor;
  const set = () => (store.contactSets as Set[])[0];
  return { motor, set, calls, tabs, maxTabs: () => maxTabs };
}

describe("búsqueda de contactos en segundo plano (0.8.2)", () => {
  it("busca, pide las fichas en dos partes y las junta", async () => {
    const { motor, set, calls, tabs } = crear();
    expect(await motor.buscar("k")).toEqual({ ok: true });
    const s = set();
    expect(s.estado).toBe("listo");
    expect(calls.filter((c) => c.path.endsWith("/plan"))).toHaveLength(1);
    expect(calls.filter((c) => c.path.endsWith("/fichas")).map((c) => c.body.parte).sort()).toEqual(["decide", "referidos"]);
    expect(s.contactos!.map((c) => c.url)).toEqual([perfil("lider"), perfil("reclu"), perfil("ana"), perfil("par")]);
    // Quien decide muestra al contacto tuyo que lo conoce, aunque vinieron en partes distintas.
    expect(s.contactos![0].presentadores).toEqual([{ nombre: "ana", url: perfil("ana") }]);
    expect((s.contexto as Json).caminos).toBe("caminos referidos");
    expect(s.progreso).toBeNull();
    expect(s.stats).toMatchObject({ perfiles: 2, fallos: 0 });
    expect(tabs.size).toBe(0);
    // Las fichas piden la respuesta en camino; una pestaña nueva por página.
    expect(calls.filter((c) => c.path.endsWith("/fichas")).every((c) => c.stream)).toBe(true);
  });

  it("si una parte de las fichas falla, muestra la otra y reintenta sólo la que falta, sin usar el cupo", async () => {
    const { motor, set, calls } = crear({ fichasFallan: 2 });
    await motor.buscar("k");
    expect(set()).toMatchObject({ estado: "listo", fichasFaltan: ["referidos"], fichasEstado: "error" });
    expect(set().contactos!.map((c) => c.url)).toEqual([perfil("lider"), perfil("reclu")]);
    // La persona edita una nota antes de reintentar: no se pierde.
    set().contactos![0].nota = "editada";
    const antes = calls.length;
    await motor.buscar("k", "fichas");
    const nuevas = calls.slice(antes);
    expect(nuevas.map((c) => [c.path.split("/").pop(), c.body.parte])).toEqual([["fichas", "referidos"]]);
    expect(set()).toMatchObject({ estado: "listo", fichasFaltan: [] });
    expect(set().contactos!.map((c) => c.url)).toEqual([perfil("lider"), perfil("reclu"), perfil("ana"), perfil("par")]);
    expect(set().contactos![0].nota).toBe("editada");
  });

  it("un perfil que no se pudo leer se saltea y la búsqueda sigue", async () => {
    const { motor, set } = crear({ perfilFalla: true });
    await motor.buscar("k");
    expect(set().estado).toBe("listo");
    expect(set().stats).toMatchObject({ perfiles: 1, fallos: 1 });
  });

  it("si se corta, «Retomar» sigue desde lo guardado sin volver a pedir el plan", async () => {
    const { motor, set, calls } = crear({ fichasFallan: 2 });
    await motor.buscar("k");
    // Simula que la búsqueda se cortó a mitad de LinkedIn: quedaron hechos los primeros pasos.
    const s = set();
    s.estado = "buscando";
    s.progreso = { ...(s.progreso as Json), listoLinkedIn: false, hechos: ["empresa", "b:0", "b:1"], fichas: {} };
    const antes = calls.length;
    await motor.buscar("k", "retomar");
    const nuevas = calls.slice(antes).map((c) => c.path.split("/").pop());
    expect(nuevas).not.toContain("plan");
    expect(set().estado).toBe("listo");
  });

  it("si fallan las dos partes, el error ofrece reintentar las fichas", async () => {
    const { motor, set, calls } = crear({ fichasFallan: 9, decideFalla: true });
    await motor.buscar("k");
    expect(set()).toMatchObject({ estado: "error", reintento: "fichas", error: "La IA tardó demasiado." });
    expect(calls.filter((c) => c.path.endsWith("/fichas"))).toHaveLength(4);
  });

  it("lee varias páginas a la vez, pero suma lo leído en el orden de siempre (0.8.5)", async () => {
    const { motor, set, calls, tabs, maxTabs } = crear({ lentas: ["tipo=primer_grado", "/in/lider/"] });
    await motor.buscar("k");
    expect(set().estado).toBe("listo");
    expect(maxTabs()).toBeGreaterThan(1);
    expect(maxTabs()).toBeLessThanOrEqual(3);
    expect(tabs.size).toBe(0);
    // La búsqueda de 1.er grado terminó última, pero sus tarjetas siguen primero.
    const pre = calls.find((c) => c.path.endsWith("/preseleccion"))!;
    expect((pre.body.tarjetas as Json[]).map((t) => t.busqueda)).toEqual(["primer_grado", "liderazgo", "equipo", "recruiting"]);
    expect(set().stats).toMatchObject({ busquedasPersonas: 4, busquedasPosts: 1, perfiles: 2, fallos: 0 });
  });

  it("si LinkedIn pide ingresar a mitad de los perfiles, corta, cierra las pestañas y ofrece retomar", async () => {
    const { motor, set, tabs } = crear({ login: "/in/reclu/", lentas: ["/in/lider/"] });
    await motor.buscar("k");
    expect(set()).toMatchObject({ estado: "error", reintento: "retomar", error: "Ingresá a LinkedIn en este Chrome y tocá «Retomar»." });
    expect(tabs.size).toBe(0);
    // El perfil que sí se leyó antes de cortar queda guardado para retomar.
    expect((set().progreso as Json).hechos).toContain(`perfil:${perfil("lider")}`);
  });

  it("filtra por varias empresas a la vez (la unidad figura con otro empleador, 0.8.6)", () => {
    const { motor } = crear();
    const url = "https://www.linkedin.com/search/results/people/?currentCompany=%5B%22EMPRESA_ID%22%5D&keywords=ads";
    const out = (motor as unknown as { conEmpresas(u: string, ids: string[]): string }).conEmpresas(url, ["30846", "96151950"]);
    expect(new URL(out).searchParams.get("currentCompany")).toBe('["30846","96151950"]');
  });

  it("no corre dos veces la misma búsqueda", async () => {
    const { motor } = crear();
    const a = motor.buscar("k");
    expect(await motor.buscar("k")).toEqual({ running: true });
    await a;
  });
});
