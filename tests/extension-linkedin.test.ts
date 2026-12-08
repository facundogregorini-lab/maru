import { readFileSync } from "node:fs";
import { JSDOM, type DOMWindow } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { profileUrl } from "@/lib/contactos";

const linkedin = readFileSync(new URL("../extension/linkedin.js", import.meta.url), "utf8");
const fixture = (name: string) => readFileSync(new URL(`./fixtures/linkedin/${name}`, import.meta.url), "utf8");

type Card = { url: string; texto: string };
type Api = {
  profileUrl(u: string): string;
  readSearch(ms?: number): Promise<{ login: boolean; cards: Card[]; timeout: boolean; limit?: boolean }>;
  readProfile(ms?: number): Promise<{ login: boolean; texto: string; creador?: boolean; timeout?: boolean }>;
  readPosts(ms?: number): Promise<{ login: boolean; posts: { autor: string; autorUrl: string; texto: string; antiguedad: string }[]; timeout: boolean }>;
  readCompanySearch(empresa: string, ms?: number): Promise<{ login: boolean; url: string | null; timeout?: boolean }>;
  readCompanyId(ms?: number): Promise<{ login: boolean; id: string | null; timeout?: boolean }>;
  companyKey(name: string): string;
  prepareInvite(note: string, ms?: number): Promise<{ estado: string; recortada?: boolean }>;
};
let dom: JSDOM | undefined;
afterEach(() => dom?.window.close());

function load(html: string, url: string, mode?: string, behavior?: string) {
  dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url });
  const win = dom.window;
  // JSDOM no calcula layout: todo lo que no está oculto mide algo.
  const visible = (el: Element) => !el.closest("[hidden]") && win.getComputedStyle(el).display !== "none";
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const v = visible(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 40, width: v ? 200 : 0, height: v ? 40 : 0, toJSON() {} };
  };
  if (mode) (win as DOMWindow & { __mode?: string }).__mode = mode;
  if (behavior) win.eval(behavior);
  win.eval(linkedin);
  return { win, api: (win as DOMWindow & { __maruLinkedIn: Api }).__maruLinkedIn };
}

const state = (win: DOMWindow) => JSON.parse(win.document.getElementById("state")!.textContent!);
const profile = (mode: string) => load(fixture("profile.html"), "https://www.linkedin.com/in/laura-gomez/", mode, fixture("profile.js"));

describe("búsqueda de personas en LinkedIn", () => {
  it("lee una tarjeta por persona, con su perfil y su texto", async () => {
    const { api } = load(fixture("search.html"), "https://www.linkedin.com/search/results/people/?keywords=%22Rebill%22%20growth");
    const { cards, login, timeout } = await api.readSearch(1000);
    expect(login).toBe(false);
    expect(timeout).toBe(false);
    // Laura (sin la conexión en común de su tarjeta) y Pedro; el miembro sin perfil y la tarjeta repetida, no.
    expect(cards.map((c) => c.url)).toEqual(["https://www.linkedin.com/in/laura-gomez/", "https://www.linkedin.com/in/pedro-ruiz/"]);
    expect(cards[0].texto).toContain("Head of Growth en Rebill");
    expect(cards[0].texto).toContain("2.º");
    expect(cards[1].texto).toContain("Talent Acquisition Partner en Rebill");
    expect(cards.every((c) => c.texto.length <= 600)).toBe(true);
  });
  it("sin resultados no espera de más", async () => {
    const { api } = load("<main><h2>No se encontraron resultados</h2></main>", "https://www.linkedin.com/search/results/people/?keywords=x");
    expect(await api.readSearch(5000)).toEqual({ login: false, cards: [], timeout: false });
  });
  it("avisa si LinkedIn pide ingresar", async () => {
    const { api } = load("<main><h1>Ingresá</h1></main>", "https://www.linkedin.com/authwall?trk=x");
    expect((await api.readSearch(500)).login).toBe(true);
  });
  it("la url del perfil es la misma que en el servidor", () => {
    const { api } = load("<main></main>", "https://www.linkedin.com/feed/");
    for (const u of ["https://www.linkedin.com/in/Laura-Gomez?x=1", "https://ar.linkedin.com/in/pedro/details/", "https://www.linkedin.com/company/rebill/", "https://evil.com/in/x", "https://www.linkedin.com/in/ACoAABcDeFgHiJ?x=1"]) {
      expect(api.profileUrl(u)).toBe(profileUrl(u));
    }
  });
});

describe("búsqueda filtrada por empresa actual (0.5.2)", () => {
  const filtered = "https://www.linkedin.com/search/results/people/?currentCompany=%5B%2274126343%22%5D&keywords=recruiter&origin=FACETED_SEARCH";

  it("lee las tarjetas div role=listitem, con o sin la empresa en el texto", async () => {
    const { api } = load(fixture("search-empresa-actual.html"), filtered);
    const { cards, timeout } = await api.readSearch(1000);
    expect(timeout).toBe(false);
    // Una por persona, con el primer perfil de la tarjeta (no la conexión en común); el id de miembro conserva mayúsculas.
    expect(cards.map((c) => c.url)).toEqual([
      "https://www.linkedin.com/in/marta-quiroga/",
      "https://www.linkedin.com/in/tomas-rivera-1/",
      "https://www.linkedin.com/in/sofia-benitez/",
      "https://www.linkedin.com/in/ACoAABcDeFgHiJ/",
    ]);
    expect(cards[0].texto).toContain("Actual: GTM Recruiter en Anthropic");
    expect(cards[1].texto).toContain("Anterior: Senior Sales Recruiter en Mercado Pago");
    // Con el filtro, LinkedIn trae gente de la empresa aunque la tarjeta no la nombre.
    expect(cards[2].texto).not.toContain("Anthropic");
  });
  it("reconoce el «No se han encontrado resultados» de LinkedIn sin esperar", async () => {
    const { api } = load("<main><h2>No se han encontrado resultados</h2><p>Prueba a quitar filtros.</p></main>", filtered);
    const started = Date.now();
    expect(await api.readSearch(5000)).toEqual({ login: false, cards: [], timeout: false });
    expect(Date.now() - started).toBeLessThan(2000);
  });
  it("en la búsqueda de empresas toma el primer resultado si se llama como la empresa", async () => {
    const url = "https://www.linkedin.com/search/results/companies/?keywords=Anthropic";
    expect(await load(fixture("company-search.html"), url).api.readCompanySearch("Anthropic", 1000)).toMatchObject({ login: false, url: "https://www.linkedin.com/company/anthropicresearch/" });
    dom?.window.close();
    expect((await load(fixture("company-search.html"), url).api.readCompanySearch("Anthropic, PBC", 1000)).url).toBe("https://www.linkedin.com/company/anthropicresearch/");
    dom?.window.close();
    // Si el primero es otra empresa, no se busca más abajo: se vuelve a la búsqueda por palabras.
    expect((await load(fixture("company-search.html"), url).api.readCompanySearch("Anthropic Ventures", 1000)).url).toBeNull();
    dom?.window.close();
    // El nombre con dominio («Rebill.com») coincide con el de la vacante.
    const rebill = '<main><ul><li><a href="https://www.linkedin.com/company/rebill/"><img alt=""></a><a href="https://www.linkedin.com/company/rebill/">Rebill.com</a></li></ul></main>';
    expect((await load(rebill, "https://www.linkedin.com/search/results/companies/?keywords=Rebill").api.readCompanySearch("Rebill", 1000)).url).toBe("https://www.linkedin.com/company/rebill/");
  });
  it("sin empresas en los resultados devuelve null sin esperar", async () => {
    const { api } = load("<main><h2>No se han encontrado resultados</h2></main>", "https://www.linkedin.com/search/results/companies/?keywords=x");
    expect(await api.readCompanySearch("x", 5000)).toEqual({ login: false, url: null, timeout: false });
  });
  it("saca el id de la página de la empresa", async () => {
    expect(await load(fixture("company-page.html"), "https://www.linkedin.com/company/anthropicresearch/home/").api.readCompanyId(1000)).toEqual({ login: false, id: "74126343", timeout: false });
    dom?.window.close();
    // Si cambia la tarjeta de arriba, sirve el link «N empleados».
    const soloLink = '<main><h1>Rebill</h1><a href="/search/results/people/?currentCompany=%5B%2299887766%22%5D&origin=COMPANY_PAGE_CANNED_SEARCH">120 empleados</a></main>';
    expect((await load(soloLink, "https://www.linkedin.com/company/rebill/").api.readCompanyId(1000)).id).toBe("99887766");
    dom?.window.close();
    expect((await load("<main><h1>Rebill</h1></main>", "https://www.linkedin.com/company/rebill/").api.readCompanyId(300)).id).toBeNull();
  });
  it("compara nombres de empresa sin tildes, signos ni forma societaria", () => {
    const { api } = load("<main></main>", "https://www.linkedin.com/feed/");
    expect(api.companyKey("Mercado Libre S.A.")).toBe("mercado libre");
    expect(api.companyKey("  Ualá  ")).toBe("uala");
    expect(api.companyKey("Anthropic, PBC")).toBe("anthropic");
    expect(api.companyKey("Globant")).not.toBe(api.companyKey("Globant Ventures"));
    // LinkedIn a veces muestra el dominio como nombre: «Rebill.com» (visto el 02/12/2026).
    expect(api.companyKey("Rebill.com")).toBe(api.companyKey("Rebill"));
    expect(api.companyKey("Monday.com")).toBe("monday");
    expect(api.companyKey("Rebill")).not.toBe(api.companyKey("Rebill Labs"));
  });
});

describe("perfiles y posts (0.6.0)", () => {
  it("lee el perfil completo: titular, contactos en común, acerca de, experiencia, educación y actividad", async () => {
    const { api, win } = load(fixture("profile-full.html"), "https://www.linkedin.com/in/heidi-ejemplo/");
    win.scrollBy = () => {};
    win.scrollTo = () => {};
    const { texto, creador, login } = await api.readProfile(1000);
    expect(login).toBe(false);
    expect(texto).toContain("Head of Global Partner Marketing at Anthropic");
    expect(texto).toContain("Ana Ruiz, Leo Paz y 1 contacto más en común");
    expect(texto).toContain("## Acerca de\nLidero partner marketing global.");
    expect(texto).toContain("Salesforce · 2018 - 2024");
    expect(texto).toContain("## Educación\nUC Berkeley");
    expect(texto).toContain("My team is hiring");
    expect(texto).not.toContain("Co-marketing\n");
    // Modo creador: «Seguir» es el botón principal y «Conectar» está dentro de «Más».
    expect(creador).toBe(true);
    expect(texto.length).toBeLessThanOrEqual(6000);
  });
  it("lee el perfil sin h1, con el nombre en un h2 (estructura de diciembre de 2026)", async () => {
    const { api } = load(fixture("profile-h2.html"), "https://www.linkedin.com/in/paula-ejemplo/");
    const r = (await api.readProfile(1000)) as Awaited<ReturnType<Api["readProfile"]>> & { comunesUrl?: string };
    expect(r.timeout).toBeUndefined();
    expect(r.texto).toMatch(/^Paula Ejemplo/);
    expect(r.texto).toContain("Head of Growth | Performance Marketing | ex-Uber");
    expect(r.texto).toContain("28 contactos más en común");
    expect(r.texto).toContain("## Experiencia\nVP of Performance Marketing · ARQ · 2023 - actualidad");
    expect(r.texto).toContain("## Educación\nUniversidade de São Paulo");
    expect(r.comunesUrl).toContain("facetConnectionOf");
  });
  it("prepara la invitación en un perfil sin h1", async () => {
    const { api } = load(fixture("profile-h2.html"), "https://www.linkedin.com/in/paula-ejemplo/");
    // Sin diálogo en la fixture: llega hasta tocar «Conectar», que antes ni encontraba la tarjeta.
    expect((await api.prepareInvite("Hola", 300)).estado).toBe("sin_dialogo");
  }, 10000);
  it("lee los posts de una búsqueda de contenido con autor y antigüedad", async () => {
    const { api } = load(fixture("posts.html"), "https://www.linkedin.com/search/results/content/?keywords=x");
    const { posts, timeout } = await api.readPosts(1000);
    expect(timeout).toBe(false);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ autor: "Brandon Ejemplo", autorUrl: "https://www.linkedin.com/in/brandon-ejemplo/", antiguedad: "3 d" });
    expect(posts[0].texto).toContain("We're hiring a Head of Performance Marketing");
    expect(posts[1].antiguedad).toBe("1 sem");
  });
  it("avisa cuando LinkedIn frena las búsquedas", async () => {
    const { api } = load("<main><h2>Alcanzaste el límite de uso comercial de búsquedas</h2></main>", "https://www.linkedin.com/search/results/people/?keywords=x");
    expect(await api.readSearch(3000)).toMatchObject({ cards: [], limit: true, timeout: false });
  });
});

describe("invitación con nota", () => {
  const nota = "Hola Laura, vi la búsqueda de Growth Analyst en Rebill. Llevé growth en Tucán y me encantaría conectar.";

  it("toca Conectar, agrega la nota y resalta Enviar sin enviarla", async () => {
    const { api, win } = profile("direct");
    expect(await api.prepareInvite(nota, 1000)).toEqual({ estado: "nota_lista", recortada: false });
    expect(win.document.querySelector("textarea")!.value).toBe(nota);
    expect(state(win)).toMatchObject({ note: nota, sent: false, sentWithoutNote: false, wrongPerson: false });
    const send = win.document.querySelector<HTMLElement>('[aria-label="Enviar invitación"]')!;
    expect(send.style.outline).toContain("3px solid");
    // El envío lo hace la persona.
    send.click();
    expect(state(win).sent).toBe(true);
  });
  it("respeta el largo máximo del campo", async () => {
    const { api, win } = profile("direct");
    const larga = `${nota} ${"Trabajé en adquisición y retención en varias startups de la región. ".repeat(3)}`;
    expect((await api.prepareInvite(larga, 1000)).recortada).toBe(true);
    expect(win.document.querySelector("textarea")!.value.length).toBeLessThanOrEqual(200);
  });
  it("busca Conectar dentro de «Más» y no toca el de otra persona", async () => {
    const { api, win } = profile("more");
    expect((await api.prepareInvite(nota, 1000)).estado).toBe("nota_lista");
    expect(state(win)).toMatchObject({ note: nota, sent: false, wrongPerson: false });
  });
  it("con las notas del mes agotadas, resalta «Enviar sin nota» y no lo toca", async () => {
    const { api, win } = profile("limit");
    expect((await api.prepareInvite(nota, 1000)).estado).toBe("limite_notas");
    expect(state(win)).toMatchObject({ sent: false, sentWithoutNote: false });
    const without = [...win.document.querySelectorAll<HTMLElement>('[role="dialog"] button')].find((b) => b.textContent === "Enviar sin nota")!;
    expect(without.style.outline).toContain("3px solid");
  }, 10000);
  it("reconoce una invitación pendiente y una conexión", async () => {
    expect((await profile("pending").api.prepareInvite(nota, 1000)).estado).toBe("pendiente");
    dom?.window.close();
    expect((await profile("connected").api.prepareInvite(nota, 1000)).estado).toBe("conectado");
  });
});
