import { readFileSync } from "node:fs";
import { JSDOM, type DOMWindow } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";

const content = readFileSync(new URL("../extension/content.js", import.meta.url), "utf8");

type Field = { id: string; etiqueta: string };
type Api = {
  scan(light?: boolean): Promise<{ fields: Field[] }>;
  apply(answers: { id: string; valor: string; revisar?: boolean; nota?: string }[], cv: null, pass?: number): Promise<{ completados: number; revisar: number; pendientes: number; items: { id: string; kind: string; label: string; nota?: string }[] }>;
  focusField(id: string): boolean;
};

let dom: JSDOM | undefined;
afterEach(() => dom?.window.close());

function load(html: string) {
  dom = new JSDOM(html, { runScripts: "outside-only", pretendToBeVisual: true, url: "https://jobs.ashbyhq.com/openai/x/application" });
  const win = dom.window;
  win.HTMLElement.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 40, width: 200, height: 40, toJSON() {} };
  };
  win.HTMLElement.prototype.scrollIntoView = function () {
    (win as unknown as { __scrolled: string }).__scrolled = this.id;
  };
  win.eval(content);
  return { win, api: (win as DOMWindow & { __maru: Api }).__maru };
}

const FORM = `<form>
  <label for="n">Legal name</label><input id="n" required>
  <label for="s">Expected compensation</label><input id="s">
  <label for="d">Earliest start date</label><input id="d" required>
</form>`;

describe("resultado del autocompletado para el panel", () => {
  it("devuelve lo que hay que revisar y lo que falta, con su pregunta, y marca cada campo", async () => {
    const { win, api } = load(FORM);
    const { fields } = await api.scan(true);
    const id = (label: string) => fields.find((f) => f.etiqueta === label)!.id;
    const r = await api.apply(
      [
        { id: id("Legal name"), valor: "Facundo Gregorini" },
        { id: id("Expected compensation"), valor: "USD 3.000 netos por mes", revisar: true, nota: "El aviso paga en dólares anuales." },
      ],
      null,
    );
    expect(r).toMatchObject({ completados: 2, revisar: 1, pendientes: 1 });
    expect(r.items).toEqual([
      { id: id("Expected compensation"), kind: "revisar", label: "Expected compensation", nota: "El aviso paga en dólares anuales." },
      { id: id("Earliest start date"), kind: "falta", label: "Earliest start date" },
    ]);
    const tags = [...win.document.querySelectorAll("[data-maru-tag]")].map((t) => t.textContent);
    expect(tags).toEqual(["Maru", "Revisá", "Falta"]);
    // Una segunda lectura no confunde las etiquetas de Maru con la pregunta.
    const again = await api.scan(true);
    expect(again.fields.map((f) => f.etiqueta)).toEqual(["Earliest start date"]);
    expect(win.document.querySelectorAll("[data-maru-tag]").length).toBe(0);
  });

  it("«Ir ↓» lleva la vista al campo", async () => {
    const { win, api } = load(FORM);
    const { fields } = await api.scan(true);
    expect(api.focusField(fields[2].id)).toBe(true);
    expect((win as unknown as { __scrolled: string }).__scrolled).toBe("d");
    expect(win.document.activeElement?.id).toBe("d");
  });
});
