// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { extensionVersionHere, openContactsInExtension } from "@/lib/extensionBridge";

/** Hace de bridge.js: contesta el pedido de abrir contactos con lo que diga `ok`. */
function fakeBridge(ok: boolean) {
  document.documentElement.dataset.maruExtension = "0.7.1";
  const onMessage = (e: MessageEvent) => {
    const d = e.data as { source?: string; type?: string; id?: string };
    if (d?.source !== "maru-site" || d.type !== "open-contacts") return;
    window.dispatchEvent(new MessageEvent("message", { source: window, origin: location.origin, data: { source: "maru-extension", type: "open-contacts-result", id: d.id, ok } }));
  };
  window.addEventListener("message", onMessage);
  return () => window.removeEventListener("message", onMessage);
}

let off = () => {};
afterEach(() => {
  off();
  delete document.documentElement.dataset.maruExtension;
});

const job = { jobUrl: "https://www.linkedin.com/jobs/view/4012/", title: "Marketing Manager", company: "Anthropic" };

describe("puente del sitio con la extensión", () => {
  it("sin la extensión (o con una anterior a la 0.7.1) no espera nada", async () => {
    expect(extensionVersionHere()).toBeNull();
    expect(await openContactsInExtension(job)).toBe(false);
  });

  it("con la extensión, devuelve si abrió los contactos", async () => {
    off = fakeBridge(true);
    expect(extensionVersionHere()).toBe("0.7.1");
    expect(await openContactsInExtension(job)).toBe(true);
  });

  it("si la extensión no tiene contactos para esa vacante, false", async () => {
    off = fakeBridge(false);
    expect(await openContactsInExtension(job)).toBe(false);
  });

  it("si no contesta a tiempo, false", async () => {
    document.documentElement.dataset.maruExtension = "0.7.1";
    expect(await openContactsInExtension(job, 20)).toBe(false);
  });
});
