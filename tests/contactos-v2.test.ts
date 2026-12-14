import { beforeEach, describe, expect, it, vi } from "vitest";
import { EXTENSION_VERSION } from "@/lib/extensionVersion";
import { CIERRES_NOTA, CIERRE_PRESENTAR, CIERRES_MENSAJE, NOTA_MAX, tipoDeRol } from "@/lib/contactos-mensajes";
import {
  COMPANY_ID_TOKEN,
  EXECUTIVE_RECRUITING,
  FICHAS_EDITORIAL_PATHS,
  MAX_PROFILES,
  buildSearchesV2,
  FichasRequestSchema,
  fichasBlocks,
  finalizeFichas,
  gradoOf,
  preseleccionar,
  validarEmpresa,
  type CardV2,
  type Ficha,
  type Fichas,
  type Vacante,
} from "@/lib/contactos2";
import { CONTACTOS_PROMPT_VERSION, CONTACTOS_V2_FICHAS_SYSTEM } from "@/lib/contactos-prompts";
import { signedIn } from "./session-helpers";

const askStructured = vi.fn();
vi.mock("@/lib/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/claude")>();
  return { ...actual, askStructured: (...args: unknown[]) => askStructured(...args) };
});

const planRoute = await import("@/app/api/contactos/v2/plan/route");
const preRoute = await import("@/app/api/contactos/v2/preseleccion/route");
const fichasRoute = await import("@/app/api/contactos/v2/fichas/route");

beforeEach(() => askStructured.mockReset());

function post(body: unknown, version = EXTENSION_VERSION) {
  return new Request("http://localhost/api/contactos/v2", { method: "POST", headers: signedIn({ "content-type": "application/json", "X-Maru-Version": version }), body: JSON.stringify(body) });
}

/* ---------- Caso A: Anthropic, Marketing Manager, Tech Partnerships ---------- */

const anthropic: Vacante = {
  empresa: "Anthropic",
  puesto: "Marketing Manager, Tech Partnerships",
  nivel: "ic",
  area: "partner marketing",
  equipo: "Partner Marketing",
  sedes: ["San Francisco, CA", "New York City, NY"],
  coordina_con: ["Partnerships", "Product Marketing"],
  partners: ["Salesforce", "Google", "AWS"],
  fecha_publicacion: "",
  idioma_vacante: "en",
  pais_empresa: "Estados Unidos",
  keywords: { liderazgo: '"head of partner marketing" OR "director partner marketing" OR "VP marketing" OR CMO', equipo: '"partner marketing" OR "tech partnerships"', recruiting: '"GTM recruiter" OR "marketing recruiter" OR talent' },
};

const c = (slug: string, texto: string, busqueda: CardV2["busqueda"], empresaActual = true): CardV2 => ({ url: `https://www.linkedin.com/in/${slug}/?miniProfileUrn=x`, texto, busqueda, empresaActual });

const cardsA: CardV2[] = [
  c("heidi-radenovic-eisenstein", "Heidi Radenovic Eisenstein · 2.º · Head of Global Partner Marketing at Anthropic · San Francisco Bay Area · Conectar · Anterior: Salesforce", "liderazgo"),
  c("menlo-partner", "Matt M. · 3.er+ · Partner at Menlo Ventures · Investor in Anthropic · Menlo Park, CA · Seguir", "liderazgo"),
  c("ex-cmo", "Pat Q. · 3.er+ · Marketing advisor · Anterior: CMO en Anthropic · Seguir", "liderazgo", false),
  c("saqib-m", "Saqib M. · 2.º · Partner Marketing · San Francisco, CA · Conectar", "equipo"),
  c("bethany-boehm", "Bethany Boehm · 3.er+ · Partner Marketing @ Anthropic | ex-Google · New York, NY · Conectar", "equipo"),
  c("bronwyn-lait", "Bronwyn Lait · 3.er+ · Field Marketing · London, England, United Kingdom · Conectar", "equipo"),
  c("natalie-h", "Natalie H. · 3.er+ · People Systems at Anthropic · San Francisco, CA · Conectar", "recruiting"),
  c("angela-gribble-raquepau", "Angela Gribble Raquepau · 2.º · GTM Recruiter at Anthropic · San Francisco, CA · Conectar · Juan Pérez y 2 contactos más en común", "recruiting"),
  c("grace-bibby", "Grace Bibby · 3.er+ · Recruiting, GTM @ Anthropic · New York, NY · Conectar", "recruiting"),
  c("jessica-a", "Jessica A · 3.er+ · Talent · ex-Snowflake · San Francisco Bay Area · Conectar", "recruiting"),
];

/* ---------- Caso B: OpenAI, Head of Performance Marketing ---------- */

const openai: Vacante = {
  ...anthropic,
  empresa: "OpenAI",
  puesto: "Head of Performance Marketing",
  nivel: "head_director",
  area: "performance marketing",
  equipo: "Growth",
  sedes: ["San Francisco"],
  partners: ["Meta", "Google"],
  fecha_publicacion: "hace 2 días",
  keywords: { liderazgo: 'CMO OR "interim CMO" OR "VP marketing" OR "head of growth"', equipo: '"performance marketing" OR "paid media" OR growth', recruiting: '"GTM recruiter" OR "marketing recruiter"' },
};

const cardsB: CardV2[] = [
  c("taylor-knaack", "Taylor Knaack · 1.er · Recruiting at OpenAI · San Francisco, CA · Enviar mensaje", "primer_grado"),
  c("brandon-mcgraw", "Brandon McGraw · 2.º · Interim CMO, Consumer & Hardware at OpenAI · San Francisco Bay Area · Conectar", "liderazgo"),
  c("micah-moreau", "Micah Moreau · 2.º · Growth Marketing Lead at OpenAI · San Francisco, CA · Conectar · Ana Ruiz, Leo Paz y 1 contacto más en común", "liderazgo"),
  c("james-bradicich", "James Bradicich · 3.er+ · Marketing · San Francisco, CA · Conectar", "equipo"),
  c("viivi-reinikainen", "Viivi Reinikainen · 2.º · Head of GTM Recruitment at OpenAI · San Francisco, CA · Conectar", "recruiting_liderazgo"),
  c("daniel-galin", "Daniel Galin · 3.er+ · Executive Recruiting @ OpenAI · Conectar", "recruiting_liderazgo"),
  c("brad-hartman-maloy", "Brad Hartman-Maloy · 2.º · HRBP at OpenAI · San Francisco, CA · Conectar", "recruiting"),
];

describe("búsquedas v2", () => {
  it("1.er grado primero, liderazgo, equipo y recruiting, todas filtradas por empresa actual", () => {
    const { busquedas, posts } = buildSearchesV2(anthropic);
    expect(busquedas.map((b) => b.tipo)).toEqual(["primer_grado", "liderazgo", "equipo", "recruiting"]);
    const first = new URL(busquedas[0].urlEmpresa);
    expect(first.searchParams.get("network")).toBe('["F"]');
    expect(first.searchParams.get("currentCompany")).toBe(`["${COMPANY_ID_TOKEN}"]`);
    expect(first.searchParams.get("keywords")).toBeNull();
    for (const b of busquedas.slice(1)) expect(new URL(b.urlEmpresa).searchParams.get("currentCompany")).toBe(`["${COMPANY_ID_TOKEN}"]`);
    expect(busquedas[1].urlEmpresa).not.toContain("+");
    expect(posts).toHaveLength(2);
    expect(new URL(posts[0].url).pathname).toBe("/search/results/content/");
    expect(new URL(posts[0].url).searchParams.get("sortBy")).toBe('"date_posted"');
    expect(posts[0].keywords).toBe('Anthropic hiring "Marketing Manager, Tech Partnerships"');
  });
  it("para un puesto de Head suma recruiting de liderazgo", () => {
    const { busquedas } = buildSearchesV2(openai);
    expect(busquedas.map((b) => b.tipo)).toContain("recruiting_liderazgo");
    expect(busquedas.find((b) => b.tipo === "recruiting_liderazgo")!.keywords).toBe(EXECUTIVE_RECRUITING);
  });
  it("sin empresa no hay búsquedas", () => {
    expect(buildSearchesV2({ ...anthropic, empresa: " " }).busquedas).toEqual([]);
  });
});

describe("empresa actual y grado", () => {
  it("lee el grado de conexión en español y en inglés", () => {
    expect(gradoOf("Taylor · 1.er · Recruiting")).toBe("1");
    expect(gradoOf("Heidi · 2.º · Head")).toBe("2");
    expect(gradoOf("Bethany · 3.er+ · Partner")).toBe("3");
    expect(gradoOf("Ann · 1st · VP")).toBe("1");
    expect(gradoOf("Ann · 2nd degree connection")).toBe("2");
    expect(gradoOf("Juan Pérez · Recruiter · 1 o 2 años")).toBe("fuera");
  });
  it("descarta inversores, ex empleados y gente de otra empresa; acepta el filtro sin otra afiliación", () => {
    const by = (slug: string) => cardsA.find((x) => x.url.includes(slug))!;
    expect(validarEmpresa(by("heidi"), "Anthropic")).toEqual({ ok: true, segura: true });
    expect(validarEmpresa(by("menlo"), "Anthropic")).toMatchObject({ ok: false });
    expect(validarEmpresa(by("ex-cmo"), "Anthropic")).toMatchObject({ ok: false, motivo: "trabajó antes en la empresa" });
    expect(validarEmpresa(by("saqib"), "Anthropic")).toEqual({ ok: true, segura: false });
    expect(validarEmpresa(c("x", "Ana · 2.º · Growth @ Rappi · Buenos Aires", "equipo"), "Anthropic")).toMatchObject({ ok: false, motivo: "trabaja en Rappi" });
    // «en» no cuenta como afiliación: «Especialista en Growth».
    expect(validarEmpresa(c("y", "Ana · 2.º · Especialista en Growth · Madrid", "equipo"), "Anthropic")).toEqual({ ok: true, segura: false });
  });
});

describe("preselección (caso A: Anthropic)", () => {
  const pre = preseleccionar(anthropic, cardsA);
  const urls = (list: { url: string }[]) => list.map((x) => x.url.replace("https://www.linkedin.com/in/", "").replace("/", ""));
  it("descarta al inversor, al ex CMO y a People Systems", () => {
    expect(urls(pre.descartadas).sort()).toEqual(["ex-cmo", "menlo-partner", "natalie-h"]);
    expect(pre.descartadas.find((d) => d.url.includes("natalie"))!.motivo).toBe("RR. HH. que no recluta");
  });
  it("abre a la líder primero y como mucho diez perfiles", () => {
    expect(pre.abrir.length).toBeLessThanOrEqual(MAX_PROFILES);
    expect(urls(pre.abrir.map((url) => ({ url })))[0]).toBe("heidi-radenovic-eisenstein");
    expect(urls(pre.abrir.map((url) => ({ url })))).toEqual(expect.arrayContaining(["angela-gribble-raquepau", "grace-bibby"]));
  });
});

describe("preselección (caso B: OpenAI)", () => {
  const pre = preseleccionar(openai, cardsB);
  it("el contacto de 1.er grado es el primer perfil para abrir", () => {
    expect(pre.abrir[0]).toBe("https://www.linkedin.com/in/taylor-knaack/");
    expect(pre.validas.find((x) => x.url.includes("taylor"))!.grado).toBe("1");
  });
  it("saca al HRBP y abre recruiting de liderazgo", () => {
    expect(pre.descartadas.map((d) => d.url)).toContain("https://www.linkedin.com/in/brad-hartman-maloy/");
    expect(pre.abrir).toContain("https://www.linkedin.com/in/viivi-reinikainen/");
  });
  it("si no hay ningún recruiter, deja una persona de RR. HH. marcada", () => {
    const soloHr = preseleccionar(openai, [cardsB[1], cardsB[6]]);
    expect(soloHr.validas.find((x) => x.url.includes("brad"))!.soloRrhh).toBe(true);
  });
});

/* ---------- Fichas ---------- */

const ficha = (slug: string, extra: Partial<Ficha> = {}): Ficha => ({
  url: `https://www.linkedin.com/in/${slug}/`,
  nombre: slug,
  cargo: "Cargo",
  sede: "San Francisco, CA",
  grado: "2",
  rol: "equipo",
  confianza: "media",
  senales: ["señal"],
  trayectoria: "Trayectoria.",
  vinculo: "Sin vínculo directo",
  contactos_en_comun: [],
  solo_via_oficial: false,
  angulo: "Ángulo.",
  pitch: "Scaled paid media at Mercado Libre & Fever.",
  cuerpo: "I scaled paid acquisition at Mercado Libre to 3x new buyers in 18 months while cutting CAC 25%. Your team's push into new consumer surfaces is exactly the kind of growth problem I've worked on.",
  recomendado: true,
  ...extra,
});
const contexto: Fichas["contexto"] = { antiguedad: "Publicada hace 2 días.", posts: "Sin posts.", caminos: "Taylor Knaack (1.er grado).", orden_notas: "Primero Brandon." };

describe("fichas (caso B: OpenAI)", () => {
  const body = { vacante: openai, tarjetas: cardsB, perfiles: [{ url: "https://www.linkedin.com/in/micah-moreau/", texto: "Micah Moreau · Growth Marketing Lead · Ana Ruiz, Leo Paz y 1 contacto más en común" }] };
  const out = finalizeFichas(
    {
      contexto,
      contactos: [
        ficha("brandon-mcgraw", { rol: "lider_area", senales: ["Interim CMO, Consumer & Hardware"] }),
        ficha("micah-moreau", { rol: "jefe_directo", contactos_en_comun: ["Ana Ruiz", "Leo Paz", "Inventado Gómez"] }),
        ficha("taylor-knaack", { rol: "recruiting", grado: "2", recomendado: false }),
        ficha("james-bradicich", { rol: "jefe_directo", senales: [] }),
        ficha("brad-hartman-maloy", { rol: "recruiting" }),
        ficha("viivi-reinikainen", { rol: "recruiting_liderazgo", pitch: "Available to talk anytime this week, also open to relocating to SF." }),
        ficha("nadie-inventado"),
      ],
    },
    body,
  );
  it("el 1.er grado es «Puede referirte», aunque la IA diga otra cosa, y queda entre los recomendados", () => {
    const taylor = out.contactos.find((x) => x.url.includes("taylor-knaack"))!;
    expect(taylor).toMatchObject({ rol: "puede_referirte", grado: "1", recomendado: true });
  });
  it("sin señales no hay «jefe directo»: pasa a los pares con confianza baja", () => {
    const solo = finalizeFichas({ contexto, contactos: [ficha("james-bradicich", { rol: "jefe_directo", senales: [] })] }, body);
    expect(solo.contactos[0]).toMatchObject({ rol: "par", grupo: "pares", confianza: "baja" });
    expect(out.contactos.find((x) => x.url.includes("brandon"))!.rol).toBe("lider_area");
  });
  it("saca al HRBP, a quien no estaba en las tarjetas y los contactos en común inventados", () => {
    expect(out.contactos.map((x) => x.url)).not.toContain("https://www.linkedin.com/in/brad-hartman-maloy/");
    expect(out.contactos.map((x) => x.url)).not.toContain("https://www.linkedin.com/in/nadie-inventado/");
    expect(out.contactos.find((x) => x.url.includes("micah"))!.contactos_en_comun).toEqual(["Ana Ruiz", "Leo Paz"]);
  });
  it("notas dentro del límite, con el cierre de su tipo de contacto, como mucho 6 fichas y 3 recomendadas", () => {
    expect(out.contactos.every((x) => x.nota.length <= NOTA_MAX && x.nota.endsWith(CIERRES_NOTA[tipoDeRol(x.rol)].en))).toBe(true);
    expect(out.contactos.every((x) => x.nota.includes("I just applied for the Head of Performance Marketing role."))).toBe(true);
    expect(out.contactos.length).toBeLessThanOrEqual(6);
    expect(out.contactos.filter((x) => x.recomendado).length).toBeLessThanOrEqual(3);
    expect(out.contactos.every((x) => x.porque.length > 0)).toBe(true);
  });
});

describe("prompt v2", () => {
  it("pide decir que ya aplicó, ofrecer algo concreto y no rellenar con RR. HH.", () => {
    expect(CONTACTOS_V2_FICHAS_SYSTEM).toContain("YA APLICÓ");
    expect(CONTACTOS_V2_FICHAS_SYSTEM).toContain("Sin vínculo directo");
    expect(CONTACTOS_V2_FICHAS_SYSTEM).toContain("People Systems");
    expect(CONTACTOS_V2_FICHAS_SYSTEM).toContain("80 caracteres");
    expect(CONTACTOS_PROMPT_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}\.\d+$/);
  });
  it("manda grado, búsqueda, perfiles y posts, sin email ni teléfono", () => {
    const text = (fichasBlocks({
      vacante: openai,
      textoVacante: "Head of Performance Marketing",
      profile: undefined,
      tarjetas: cardsB,
      perfiles: [{ url: "https://www.linkedin.com/in/micah-moreau/", texto: "Acerca de: growth" }],
      posts: [{ autor: "Brandon McGraw", texto: "My team is hiring a Head of Performance Marketing", antiguedad: "1 sem" }],
    })[0] as { text: string }).text;
    expect(text).toContain('busqueda="primer_grado" grado="1"');
    expect(text).toContain('<perfil url="https://www.linkedin.com/in/micah-moreau/">');
    expect(text).toContain('<post autor="Brandon McGraw" antiguedad="1 sem">');
    expect(text).toContain('nivel="head_director"');
  });
});

describe("rutas v2", () => {
  const page = { url: "https://jobs.ashbyhq.com/openai/cf0516c9", title: "Head of Performance Marketing", text: "OpenAI is hiring a Head of Performance Marketing to lead paid media and growth. ".repeat(5) };
  it("/plan devuelve vacante, búsquedas, posts y la versión del prompt", async () => {
    askStructured.mockResolvedValue(openai);
    const res = await planRoute.POST(post({ page }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.vacante.nivel).toBe("head_director");
    expect(data.busquedas[0].tipo).toBe("primer_grado");
    expect(data.posts).toHaveLength(2);
    expect(data.promptVersion).toBe(CONTACTOS_PROMPT_VERSION);
    expect(askStructured.mock.calls[0][0].verbatim).toBe(true);
  });
  it("/plan pide actualizar a extensiones viejas y no llama a la IA sin vacante", async () => {
    expect((await planRoute.POST(post({ page }, "0.3.0"))).status).toBe(426);
    expect((await planRoute.POST(post({ page: { ...page, text: "x" } }))).status).toBe(422);
    expect(askStructured).not.toHaveBeenCalled();
  });
  it("/preseleccion no usa IA", async () => {
    const res = await preRoute.POST(post({ vacante: openai, tarjetas: cardsB }));
    expect(res.status).toBe(200);
    expect((await res.json()).abrir[0]).toBe("https://www.linkedin.com/in/taylor-knaack/");
    expect(askStructured).not.toHaveBeenCalled();
  });
  it("/fichas valida contra las tarjetas y declara la prosa para la revisión editorial", async () => {
    askStructured.mockResolvedValue({ contexto, contactos: [ficha("brandon-mcgraw", { rol: "lider_area" }), ficha("nadie")] });
    const res = await fichasRoute.POST(post({ vacante: openai, textoVacante: page.text, tarjetas: cardsB }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.contactos.map((x: { url: string }) => x.url)).toEqual(["https://www.linkedin.com/in/brandon-mcgraw/"]);
    expect(data.contexto.caminos).toContain("Taylor");
    expect(askStructured.mock.calls[0][0].editorialPaths).toEqual(FICHAS_EDITORIAL_PATHS);
  });
  it("/fichas rechaza un pedido sin tarjetas", async () => {
    expect((await fichasRoute.POST(post({ vacante: openai, textoVacante: "x", tarjetas: [] }))).status).toBe(400);
  });
});

describe("ex empleados", () => {
  it("«ex-Anthropic» se descarta; «ex-Google» en alguien de Anthropic, no", () => {
    expect(validarEmpresa(c("a", "Ana · 2.º · Growth advisor · ex-Anthropic · SF", "equipo"), "Anthropic")).toMatchObject({ ok: false });
    expect(validarEmpresa(c("b", "Bea · 2.º · Partner Marketing @ Anthropic | ex-Google · NY", "equipo"), "Anthropic")).toEqual({ ok: true, segura: true });
  });
});

/* ---------- Referidos internos (0.8.1) ---------- */

describe("referidos internos", () => {
  const comun = (slug: string, texto: string, busqueda: CardV2["busqueda"], conoce: string[]): CardV2 => ({ url: `https://www.linkedin.com/in/${slug}/`, texto, busqueda, conoce });
  const brandon = "https://www.linkedin.com/in/brandon-mcgraw/";
  const viivi = "https://www.linkedin.com/in/viivi-reinikainen/";
  const tarjetas: CardV2[] = [
    ...cardsB,
    c("sofia-k", "Sofía K. · 3.er+ · Performance Marketing Manager at OpenAI · San Francisco, CA · Conectar", "equipo"),
    c("tomas-b", "Tomás B. · 2.º · Paid Media Specialist at OpenAI · San Francisco, CA · Conectar · Ana Ruiz y 2 contactos más en común", "equipo"),
    c("julia-w", "Julia W. · 2.º · Director, Growth at OpenAI · San Francisco, CA · Conectar", "equipo"),
    comun("lucia-f", "Lucía F. · 1.er · Growth Lead at Rappi · Buenos Aires", "contacto_lider", [brandon]),
    comun("martin-g", "Martín G. · 1.er · Talent Partner at Globant · Buenos Aires", "contacto_recruiting", [viivi]),
    comun("no-es-contacto", "Pepe · 2.º · Marketing at Meta", "contacto_lider", [brandon]),
    comun("conoce-a-nadie", "Rita · 1.er · Marketing at Meta", "contacto_lider", ["https://www.linkedin.com/in/inventado/"]),
  ];
  const body = { vacante: openai, tarjetas, perfiles: [] };
  const fichas: Fichas = {
    contexto,
    contactos: [
      ficha("brandon-mcgraw", { rol: "lider_area", senales: ["Interim CMO"] }),
      ficha("viivi-reinikainen", { rol: "recruiting_liderazgo" }),
      ficha("sofia-k", { rol: "equipo", grado: "3" }),
      ficha("tomas-b", { rol: "par" }),
      ficha("julia-w", { rol: "par", senales: ["Director, Growth"] }),
      ficha("lucia-f", { rol: "puede_referirte", grado: "1" }),
      ficha("martin-g", { rol: "recruiting", grado: "1" }),
      ficha("taylor-knaack", { rol: "puede_referirte", grado: "1" }),
      ficha("no-es-contacto", { rol: "puede_presentarte" }),
      ficha("conoce-a-nadie", { rol: "puede_presentarte" }),
    ],
  };
  const out = finalizeFichas(fichas, body);
  const by = (slug: string) => out.contactos.find((x) => x.url.includes(slug))!;

  it("la búsqueda del equipo es de 2.º y 3.er grado", () => {
    const equipo = buildSearchesV2(openai).busquedas.find((b) => b.tipo === "equipo")!;
    expect(new URL(equipo.urlEmpresa).searchParams.get("network")).toBe('["S","O"]');
  });
  it("reparte en grupos, con como mucho 6 fichas ordenadas por puntaje", () => {
    expect(out.contactos.length).toBe(6);
    const puntajes = out.contactos.map((x) => x.puntaje);
    expect(puntajes).toEqual([...puntajes].sort((a, b) => b - a));
    expect(by("lucia-f")).toMatchObject({ rol: "puede_presentarte", conoce: [{ url: brandon, nombre: "Brandon McGraw" }] });
    expect(by("lucia-f").porque).toBe("Contacto tuyo que conoce a Brandon McGraw");
    expect(by("martin-g")).toMatchObject({ rol: "puede_presentarte", grupo: "conoce_recruiting" });
    expect(by("taylor-knaack")).toMatchObject({ rol: "puede_referirte", grupo: "en_empresa" });
    expect(by("brandon-mcgraw").grupo).toBe("decide");
    expect(by("viivi-reinikainen").grupo).toBe("recruiting");
  });
  it("quien decide muestra qué contacto tuyo lo conoce", () => {
    expect(by("brandon-mcgraw").presentadores!.map((p) => p.url)).toEqual(["https://www.linkedin.com/in/lucia-f/"]);
    expect(by("viivi-reinikainen").presentadores![0].url).toBe("https://www.linkedin.com/in/martin-g/");
  });
  it("pares: nunca un Director, y 2.º grado antes que 3.º; el mensaje pide una charla o un referido", () => {
    const equipo = finalizeFichas({ contexto, contactos: fichas.contactos.filter((f) => /sofia|tomas|julia/.test(f.url)) }, body);
    const de = (slug: string) => equipo.contactos.find((x) => x.url.includes(slug))!;
    expect(de("julia-w")).toMatchObject({ grupo: "decide", rol: "equipo" });
    const pares = equipo.contactos.filter((x) => x.grupo === "pares").map((x) => x.url);
    expect(pares).toEqual(["https://www.linkedin.com/in/tomas-b/", "https://www.linkedin.com/in/sofia-k/"]);
    expect(de("sofia-k").rol).toBe("par");
    expect(de("sofia-k").mensaje.endsWith(CIERRES_MENSAJE.par.en)).toBe(true);
    expect(de("sofia-k").nota.endsWith(CIERRES_NOTA.par.en)).toBe(true);
  });
  it("descarta contactos en común que no son de 1.er grado o que no conocen a nadie de la empresa", () => {
    expect(out.contactos.map((x) => x.url).join()).not.toMatch(/no-es-contacto|conoce-a-nadie/);
    const text = (fichasBlocks({ ...body, textoVacante: "x", profile: undefined, posts: [] })[0] as { text: string }).text;
    expect(text).toContain('busqueda="contacto_lider" grado="1"');
    expect(text).toContain('conoce="Brandon McGraw"');
    expect(text).not.toContain("no-es-contacto");
  });
  it("el mensaje a un contacto pide la presentación con su propio cierre", () => {
    expect(by("lucia-f").mensaje.endsWith(CIERRE_PRESENTAR.en)).toBe(true);
  });
  it("a las extensiones anteriores a la 0.8.1 no les llega el rol «par»", () => {
    const old = finalizeFichas(fichas, { ...body, tarjetas: cardsB.concat(tarjetas.slice(cardsB.length, cardsB.length + 3)) }, { referidos: false });
    expect(old.contactos.some((x) => x.rol === "par")).toBe(false);
  });
  it("por partes (0.8.2): cada pedido arma sólo sus fichas y ve las otras como contexto", () => {
    const decide = finalizeFichas(fichas, { ...body, parte: "decide" });
    const refs = finalizeFichas(fichas, { ...body, parte: "referidos" });
    expect(new Set(decide.contactos.map((x) => x.grupo))).toEqual(new Set(["decide", "recruiting"]));
    expect(refs.contactos.map((x) => x.grupo)).toContain("conoce_lider");
    // Un Director que salió de la búsqueda del equipo pasa a «Quién decide» aunque lo arme la parte de referidos.
    expect(refs.contactos.find((x) => x.url.includes("julia-w"))?.grupo).toBe("decide");
    // Cada parte deja sus 6 mejores; la extensión junta las dos y vuelve a quedarse con 6 (unirFichas).
    const urls = (o: typeof out) => o.contactos.map((x) => x.url);
    expect(urls(out).every((u) => urls(decide).includes(u) || urls(refs).includes(u))).toBe(true);
    const text = (fichasBlocks({ ...body, parte: "referidos", textoVacante: "x", profile: undefined, posts: [] }) as { text?: string }[]).map((b) => b.text || "").join("\n");
    expect(text).toContain("sólo las fichas de referidos internos");
    expect(text).toMatch(/busqueda="liderazgo"[^>]*solo_contexto="si"/);
    expect(text).not.toMatch(/busqueda="contacto_lider"[^>]*solo_contexto="si"/);
    expect(FichasRequestSchema.safeParse({ ...body, parte: "otra" }).success).toBe(false);
  });
  it("la preselección no abre los perfiles de tus contactos en común", () => {
    const pre = preseleccionar(openai, tarjetas);
    expect(pre.abrir).not.toContain("https://www.linkedin.com/in/lucia-f/");
    expect(pre.validas.some((x) => x.url.includes("lucia-f"))).toBe(true);
    expect(pre.descartadas.find((x) => x.url.includes("no-es-contacto"))?.motivo).toBe("no es contacto tuyo");
  });
});
