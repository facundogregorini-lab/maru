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

type Win = DOMWindow & { __maruLauncher?: { applicationForm(): boolean; check(): boolean }; __sent: unknown[] };

function load(html: string, url = "https://job-boards.greenhouse.io/anthropic/jobs/5444778008", reply: unknown = { ok: true }) {
  dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url });
  const win = dom.window as unknown as Win;
  const visible = (el: Element) => !el.closest("[hidden]") && win.getComputedStyle(el).display !== "none";
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    const v = visible(this);
    return { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 40, width: v ? 200 : 0, height: v ? 40 : 0, toJSON() {} };
  };
  win.__sent = [];
  (win as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage: (m: unknown) => (win.__sent.push(m), Promise.resolve(reply)) } };
  win.eval(launcher);
  return win;
}

const shadow = (win: Win) => win.document.querySelector("[data-maru-launcher]")?.shadowRoot ?? null;

const FORM = `<main><h1>Marketing Manager, Tech Partnerships</h1><form>
  <label for="n">First Name</label><input id="n" name="first_name">
  <label for="e">Email</label><input id="e" type="email">
  <label for="l">LinkedIn Profile</label><input id="l">
  <label for="w">Why Anthropic?</label><textarea id="w"></textarea>
  <input type="file" name="resume"></form></main>`;

describe("botón de Maru en los portales (launcher.js)", () => {
  it("aparece con un formulario de postulación y no manda nada hasta el clic", () => {
    const win = load(FORM);
    const root = shadow(win);
    expect(root).not.toBeNull();
    expect(root!.querySelector(".fill")!.textContent).toBe("Completar con Maru");
    expect(win.__sent).toEqual([]);
  });
  it("«Completar» y «Contactos» le piden el trabajo a la extensión", async () => {
    const win = load(FORM, undefined, { error: "Para buscar contactos, tocá el ícono de Maru." });
    const root = shadow(win)!;
    (root.querySelector(".fill") as HTMLElement).click();
    (root.querySelector(".contacts") as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(win.__sent).toEqual([{ type: "fill-tab" }, { type: "contacts-tab" }]);
    // El error de contactos se muestra en la pastilla.
    expect(root.querySelector(".msg")!.textContent).toContain("ícono de Maru");
  });
  it("no aparece en una página sin formulario de postulación (buscador o newsletter)", () => {
    const win = load('<main><h1>Open roles</h1><form><input name="q" placeholder="Search"><select name="team"><option>All</option></select></form><form><input type="email" placeholder="Newsletter"></form></main>');
    expect(shadow(win)).toBeNull();
    expect(win.__maruLauncher!.applicationForm()).toBe(false);
  });
  it("aparece cuando el portal dibuja el formulario después de cargar", async () => {
    const win = load("<main><h1>Head of Performance Marketing</h1><div id='app'></div></main>", "https://jobs.ashbyhq.com/openai/cf0516c9-5227-4d7c-a8e9-219a4ac52422/application");
    expect(shadow(win)).toBeNull();
    win.document.getElementById("app")!.innerHTML = FORM;
    await new Promise((r) => setTimeout(r, 600));
    expect(shadow(win)).not.toBeNull();
  });
  it("la persona la puede cerrar para esta página", () => {
    const win = load(FORM);
    (shadow(win)!.querySelector(".close") as HTMLElement).click();
    expect(win.document.querySelector("[data-maru-launcher]")).toBeNull();
    expect(win.__maruLauncher!.check()).toBe(false);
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
  it("el manifest no suma permisos ni carga el botón por su cuenta (actualizar no desactiva la extensión)", () => {
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
    const fixed = (manifest.content_scripts as { js: string[] }[]).flatMap((c) => c.js);
    expect(fixed).not.toContain("launcher.js");
  });
});
