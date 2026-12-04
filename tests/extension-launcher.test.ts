import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM, type DOMWindow } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";

const launcher = readFileSync(new URL("../extension/launcher.js", import.meta.url), "utf8");
const ats = readFileSync(new URL("../extension/ats.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../extension/manifest.json", import.meta.url), "utf8"));

type Ats = { ATS_DOMAINS: string[]; atsPatterns(): string[]; launcherMatches(origins: string[]): string[] };
const sandbox: { self?: unknown; MARU_ATS?: Ats } = {};
sandbox.self = sandbox;
vm.runInNewContext(ats, sandbox);
const MARU_ATS = sandbox.MARU_ATS!;

let dom: JSDOM | undefined;
afterEach(() => dom?.window.close());

type Win = DOMWindow & { __maruLauncher?: { applicationForm(): boolean; jobPage(): boolean; check(): boolean; summon(): boolean }; __sent: { type: string }[] };
type Msg = { type: string; [k: string]: unknown };

const STATE = {
  profile: true,
  job: { title: "Head of Performance Marketing", company: "OpenAI" },
  cv: { kind: "tailored", title: "CV a medida · Head of Performance Marketing", sub: "Armado en Maru el 3 dic", ext: "PDF", canView: true },
  match: 82,
  quota: 4,
  datos: { ok: false, text: "Falta tu fecha de inicio" },
  steps: [
    { label: "CV a medida", done: true },
    { label: "Postulación sin enviar", done: false },
    { label: "Responsables sin contactar", done: false },
  ],
};
const PREVIEW = {
  ats: "Ashby",
  total: 12,
  groups: [
    { title: "De tu CV", count: 9, items: ["First Name", "Email", "LinkedIn Profile"] },
    { title: "Respuestas que armaste en Maru", count: 3, items: ["Why OpenAI?"] },
    { title: "Te toca a vos", count: 1, items: ["Demografía y consentimientos: Maru no los toca"], you: true },
  ],
};
const RESULT = {
  completados: 14,
  revisar: 1,
  pendientes: 2,
  tailored: true,
  items: [
    { id: "0:f7", kind: "revisar", label: "Expected compensation", nota: "Pusimos USD 3.000 netos por mes." },
    { id: "0:f9", kind: "falta", label: "Earliest start date" },
  ],
};

function load(html: string, url = "https://job-boards.greenhouse.io/anthropic/jobs/5444778008", replies: Record<string, unknown> = {}) {
  dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url });
  const win = dom.window as unknown as Win;
  const visible = (el: Element) => !el.closest("[hidden]") && win.getComputedStyle(el).display !== "none";
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const v = visible(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 40, width: v ? 200 : 0, height: v ? 40 : 0, toJSON() {} };
  };
  win.__sent = [];
  const all: Record<string, unknown> = { "panel-state": STATE, "preview-tab": PREVIEW, "fill-tab": RESULT, ...replies };
  (win as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: (m: Msg) => (win.__sent.push(m), Promise.resolve(all[m.type] ?? { ok: true })),
      getURL: (p: string) => `chrome-extension://maru/${p}`,
      onMessage: { addListener() {} },
    },
  };
  win.eval(launcher);
  return win;
}

const shadow = (win: Win) => win.document.querySelector("[data-maru-launcher]")?.shadowRoot ?? null;
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const click = (win: Win, action: string) => (shadow(win)!.querySelector(`[data-a="${action}"]`) as HTMLElement).click();
const text = (win: Win) => shadow(win)!.textContent ?? "";

const FORM = `<main><h1>Marketing Manager, Tech Partnerships</h1><form>
  <label for="n">First Name</label><input id="n" name="first_name">
  <label for="e">Email</label><input id="e" type="email">
  <label for="l">LinkedIn Profile</label><input id="l">
  <label for="w">Why Anthropic?</label><textarea id="w"></textarea>
  <input type="file" name="resume"></form></main>`;
const ASHBY = "https://jobs.ashbyhq.com/openai/cf0516c9-5227-4d7c-a8e9-219a4ac52422";

describe("panel de Maru en los portales (launcher.js)", () => {
  it("con un formulario: el aviso con el match, «Completar formulario», tus datos, el CV, la carta y quién decide", async () => {
    const win = load(FORM);
    await tick();
    expect(shadow(win)!.querySelector(".panel")).not.toBeNull();
    const t = text(win);
    expect(t).toContain("Completar formulario");
    expect(t).toContain("Te quedan 4 usos hoy");
    expect(shadow(win)!.querySelector('[role="img"]')!.getAttribute("aria-label")).toBe("Match con tu CV: 82%");
    expect(t).toContain("Tus datos para formularios");
    expect(t).toContain("Falta tu fecha de inicio");
    expect(t).toContain("CV a medida · Head of Performance Marketing");
    expect(t).toContain("Armado para este aviso el 3 dic");
    expect(t).toContain("Escribir la carta con Maru");
    expect(t).toContain("Quién decide");
    expect(win.__sent.map((m) => m.type)).toEqual(["panel-state"]);
  });

  it("sin match medido no muestra el anillo; en el aviso, el botón lleva al formulario", async () => {
    const win = load("<main><h1>Head of Performance Marketing</h1><p>About the Team</p></main>", ASHBY, { "panel-state": { ...STATE, match: null, quota: null } });
    await tick();
    expect(shadow(win)!.querySelector(".match")).toBeNull();
    expect(text(win)).toContain("Ir al formulario y completar");
    expect(text(win)).not.toContain("usos hoy");
  });

  it("tus datos abre su página, la carta abre Maru con el aviso, y la carta se marca si el formulario la pide", async () => {
    const win = load(FORM.replace("</form>", '<label for="c">Cover Letter</label><textarea id="c"></textarea></form>'));
    await tick();
    expect(text(win)).toContain("Este formulario la pide");
    click(win, "datos");
    expect(win.__sent.at(-1)).toEqual({ type: "open-datos", section: "preferencias" });
    click(win, "carta");
    expect(win.__sent.at(-1)).toEqual({ type: "open-maru", path: "/carta" });
  });

  it("abajo, los obligatorios completos del formulario, que se actualizan al escribir", async () => {
    const win = load(`<main><h1>Head of Growth</h1><form>
      <label for="n">First Name *</label><input id="n">
      <label for="e">Email</label><input id="e" type="email" required>
      <label for="s">Earliest start date</label><input id="s" aria-required="true">
      <label for="w">Why us?</label><textarea id="w"></textarea>
      <fieldset><legend>Sponsorship *</legend><label><input type="radio" name="sp" required> Yes</label><label><input type="radio" name="sp"> No</label></fieldset>
      <input type="file" name="resume"></form></main>`);
    await tick();
    expect(text(win)).toContain("0 de 4 obligatorios completos");
    const doc = win.document;
    (doc.getElementById("n") as HTMLInputElement).value = "Facundo";
    doc.getElementById("n")!.dispatchEvent(new win.Event("input", { bubbles: true }));
    (doc.querySelector('input[name="sp"]') as HTMLInputElement).checked = true;
    doc.querySelector('input[name="sp"]')!.dispatchEvent(new win.Event("change", { bubbles: true }));
    await tick(300);
    expect(text(win)).toContain("2 de 4 obligatorios completos");
    expect(text(win)).toContain("50%");
    click(win, "missing");
    expect(doc.activeElement!.id).toBe("e");
  });

  it("también aparece en el aviso (Overview), antes del formulario", async () => {
    const win = load("<main><h1>Head of Performance Marketing</h1><p>About the Team</p></main>", ASHBY);
    await tick();
    expect(win.__maruLauncher!.jobPage()).toBe(true);
    expect(shadow(win)!.querySelector(".panel")).not.toBeNull();
  });

  it("no aparece en una página sin aviso ni formulario (buscador o newsletter)", () => {
    const win = load('<main><h1>Open roles</h1><form><input name="q" placeholder="Search"><select name="team"><option>All</option></select></form><form><input type="email" placeholder="Newsletter"></form></main>', "https://job-boards.greenhouse.io/anthropic");
    expect(shadow(win)).toBeNull();
    expect(win.__maruLauncher!.applicationForm()).toBe(false);
  });

  it("vista previa sin gastar un uso, «Completar N campos» y el resultado con lo que hay que revisar", async () => {
    const win = load(FORM);
    await tick();
    click(win, "go");
    await tick();
    expect(win.__sent.map((m) => m.type)).toEqual(["panel-state", "preview-tab"]);
    expect(text(win)).toContain("Se adjunta este CV");
    expect(text(win)).toContain("Respuestas que armaste en Maru");
    expect(text(win)).toContain("Completar 12 campos");
    click(win, "fill");
    await tick();
    expect(win.__sent.at(-1)).toEqual({ type: "fill-tab", panel: true });
    expect(text(win)).toContain("88%");
    expect(text(win)).toContain("Expected compensation");
    expect(text(win)).toContain("Earliest start date (obligatoria)");
    (shadow(win)!.querySelector('[data-id="0:f9"]') as HTMLElement).click();
    expect(win.__sent.at(-1)).toEqual({ type: "focus-field", id: "0:f9", label: "Earliest start date" });
    // «Tus datos» también se editan desde el resultado (0.8.2).
    expect(text(win)).toContain("Tus datos para formularios");
    click(win, "applied");
    await tick();
    expect(win.__sent.some((m) => m.type === "applied-tab")).toBe(true);
    expect(text(win)).toContain("Guardada en tu seguimiento como Postulada.");
  });

  it("si no encuentra el campo, avisa en vez de no hacer nada (0.8.2)", async () => {
    const win = load(FORM, undefined, { "focus-field": { ok: false } });
    await tick();
    click(win, "go");
    await tick();
    click(win, "fill");
    await tick();
    (shadow(win)!.querySelector('[data-id="0:f9"]') as HTMLElement).click();
    await tick();
    expect(text(win)).toContain("No pudimos llevarte a «Earliest start date»");
  });

  it("en el aviso, «Ir al formulario» abre la pestaña Application y, cuando aparece el formulario, la vista previa", async () => {
    const win = load("<main><h1>Head of Performance Marketing</h1><button id='tab'>Application</button><div id='app'></div></main>", ASHBY);
    await tick();
    let opened = false;
    win.document.getElementById("tab")!.addEventListener("click", () => {
      opened = true;
      win.document.getElementById("app")!.innerHTML = FORM;
    });
    click(win, "go");
    expect(opened).toBe(true);
    await tick(600);
    expect(win.__sent.map((m) => m.type)).toContain("preview-tab");
  });

  it("aparece cuando el portal dibuja el formulario después de cargar", async () => {
    const win = load("<main><div id='app'></div></main>", "https://example.com/careers");
    expect(shadow(win)).toBeNull();
    win.document.getElementById("app")!.innerHTML = FORM;
    await tick(600);
    expect(shadow(win)).not.toBeNull();
  });

  it("cerrado queda como pestaña «Aplicar» en el borde, también al volver a mirar la página", async () => {
    const win = load(FORM);
    await tick();
    click(win, "close");
    expect(shadow(win)!.querySelector(".panel")).toBeNull();
    expect(shadow(win)!.querySelector(".tab")!.textContent).toContain("Aplicar");
    win.__maruLauncher!.check();
    expect(shadow(win)!.querySelector(".tab")).not.toBeNull();
    click(win, "open");
    expect(shadow(win)!.querySelector(".panel")).not.toBeNull();
  });

  it("sin CV cargado, explica cómo cargarlo", async () => {
    const win = load(FORM, undefined, { "panel-state": { profile: false, steps: [] } });
    await tick();
    expect(text(win)).toContain("cargá tu CV una vez");
  });

  it("no se carga dentro de un iframe", () => {
    dom = new JSDOM("<iframe></iframe>", { runScripts: "outside-only", url: "https://boards.greenhouse.io/x" });
    const frame = dom.window.document.querySelector("iframe")!.contentWindow as unknown as Win;
    frame.eval(launcher);
    expect(frame.__maruLauncher).toBeUndefined();
  });
});

describe("dónde se muestra", () => {
  it("sólo en los portales ya autorizados, nunca en LinkedIn ni en otros sitios", () => {
    const granted = ["https://*.greenhouse.io/*", "https://www.linkedin.com/*", "https://www.marucoach.com/*", "https://*.ashbyhq.com/*", "https://*.greenhouse.io/*"];
    expect(MARU_ATS.launcherMatches(granted)).toEqual(["https://*.ashbyhq.com/*", "https://*.greenhouse.io/*"]);
    expect(MARU_ATS.launcherMatches([])).toEqual([]);
  });
  it("«Mostrar en todos los portales» pide exactamente los permisos opcionales del manifest", () => {
    const optional = (manifest.optional_host_permissions as string[]).filter((p) => !p.includes("linkedin.com"));
    expect(MARU_ATS.atsPatterns()).toEqual(optional);
  });
  it("el ícono abre el inicio en cualquier página, con todo lo de Maru, y lo cierra (0.8.4)", async () => {
    const home = { ...STATE, portales: { activos: 3, total: 25 }, persona: { nombre: "Facundo Gregorini", titulo: "Head of Growth" }, atajo: "Alt+Shift+M" };
    const win = load("<main><h1>Noticias</h1><p>Nada que ver con empleo.</p></main>", "https://example.com/blog", { "panel-state": home });
    expect(shadow(win)).toBeNull();
    expect(win.__maruLauncher!.summon()).toBe(true);
    await tick();
    expect(text(win)).toContain("Hola, Facundo");
    expect(text(win)).toContain("Activá Maru en los portales");
    expect(text(win)).toContain("Tus datos para formularios");
    expect(text(win)).toContain("Tu seguimiento");
    expect(text(win)).toContain("Alt+Shift+M");
    (shadow(win)!.querySelector('[data-a="menu"][data-motivo="activar"]') as HTMLElement).click();
    expect(win.__sent.at(-1)).toEqual({ type: "open-menu", motivo: "activar" });
    (shadow(win)!.querySelector('[data-a="menu"][data-motivo="cv"]') as HTMLElement).click();
    expect(win.__sent.at(-1)).toEqual({ type: "open-menu", motivo: "cv" });
    // Otro clic en el ícono lo cierra.
    expect(win.__maruLauncher!.summon()).toBe(false);
    expect(win.document.querySelector("[data-maru-launcher]")).toBeNull();
  });

  it("en un aviso, el ícono abre el panel aunque la persona lo haya minimizado", async () => {
    const win = load(FORM);
    await tick();
    click(win, "close");
    expect(shadow(win)!.querySelector(".panel")).toBeNull();
    win.__maruLauncher!.summon();
    expect(shadow(win)!.querySelector(".panel")).not.toBeNull();
    expect(text(win)).toContain("Cambiar");
  });

  it("el manifest no suma permisos ni carga el botón por su cuenta (actualizar no desactiva la extensión)", () => {
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
    const fixed = (manifest.content_scripts as { js: string[] }[]).flatMap((c) => c.js);
    expect(fixed).not.toContain("launcher.js");
  });
});
