import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TRACKER_EVENT, contactedCount, findTracked, mergeContacts, listTracked, normalizeUrl, removeTracked, setNotes, setStatus, upsertTracked } from "@/lib/tracker";

let events = 0;

beforeEach(() => {
  const store = new Map<string, string>();
  events = 0;
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    dispatchEvent: (e: Event) => {
      if (e.type === TRACKER_EVENT) events++;
      return true;
    },
  });
});

afterEach(() => vi.unstubAllGlobals());

const job = { title: "Product Manager", company: "Mercado Pago", jobUrl: "https://boards.greenhouse.io/mp/jobs/123" };

describe("tracker", () => {
  it("crea la tarjeta como guardada y avisa a la vista", () => {
    const it1 = upsertTracked({ ...job, artifact: ["cv", "respuestas"] });
    expect(it1?.status).toBe("guardada");
    expect(it1?.artifacts.map((a) => a.kind)).toEqual(["cv", "respuestas"]);
    expect(listTracked()).toHaveLength(1);
    expect(events).toBe(1);
  });

  it("deduplica por link aunque cambie el formato, y suma lo que se armó", () => {
    upsertTracked({ ...job, artifact: "cv" });
    upsertTracked({ title: "", company: "", jobUrl: "https://www.boards.greenhouse.io/mp/jobs/123/?utm_source=x#apply", artifact: "carta" });
    upsertTracked({ ...job, artifact: "cv" });
    const all = listTracked();
    expect(all).toHaveLength(1);
    expect(all[0].title).toBe("Product Manager");
    expect(all[0].artifacts.map((a) => a.kind)).toEqual(["cv", "carta"]);
  });

  it("deduplica por id del inventario y, sin link, por puesto y empresa", () => {
    upsertTracked({ id: "abc123", ...job });
    upsertTracked({ id: "abc123", title: "Product Manager", company: "Mercado Pago" });
    upsertTracked({ title: "Diseñadora UX", company: "Globant" });
    upsertTracked({ title: "diseñadora  ux", company: "GLOBANT", artifact: "carta" });
    expect(listTracked()).toHaveLength(2);
    expect(findTracked({ title: "Diseñadora UX", company: "Globant" })?.artifacts).toHaveLength(1);
  });

  it("una herramienta no hace retroceder el estado; la persona sí", () => {
    const { id } = upsertTracked({ ...job, status: "entrevista" })!;
    upsertTracked({ ...job, status: "postulada" });
    expect(findTracked(job)?.status).toBe("entrevista");
    upsertTracked({ ...job, status: "oferta" });
    expect(findTracked(job)?.status).toBe("oferta");
    setStatus(id, "descartada");
    upsertTracked({ ...job, status: "postulada" });
    expect(findTracked(job)?.status).toBe("descartada");
    upsertTracked({ ...job, status: "postulada", force: true });
    expect(findTracked(job)?.status).toBe("postulada");
  });

  it("guarda notas y borra", () => {
    const { id } = upsertTracked(job)!;
    setNotes(id, "Hablé con Ana de RR. HH.");
    expect(listTracked()[0].notes).toBe("Hablé con Ana de RR. HH.");
    removeTracked(id);
    expect(listTracked()).toEqual([]);
  });

  it("ignora entradas vacías y datos rotos", () => {
    expect(upsertTracked({ title: " ", company: "" })).toBeNull();
    window.localStorage.setItem("maru:tracker:v1", "{roto");
    expect(listTracked()).toEqual([]);
  });

  it("normaliza links", () => {
    expect(normalizeUrl("https://www.x.com/a/b/?utm_campaign=1&id=2#top")).toBe("x.com/a/b?id=2");
    expect(normalizeUrl("")).toBe("");
  });
});

describe("jobFromPage", () => {
  it("entiende los títulos de Greenhouse y Lever", async () => {
    const { jobFromPage } = await import("@/lib/tracker");
    expect(jobFromPage("Job Application for Product Manager at Acme", "https://boards.greenhouse.io/acme/jobs/1")).toEqual({ title: "Product Manager", company: "Acme" });
    expect(jobFromPage("Tucán - Senior Frontend", "https://jobs.lever.co/tucan/123/apply")).toEqual({ title: "Senior Frontend", company: "Tucán" });
    expect(jobFromPage("Apply now", "https://jobs.ashbyhq.com/mercado-pago/9")).toEqual({ title: "Apply now", company: "Mercado Pago" });
    expect(jobFromPage("", "https://careers.globant.com/x")).toEqual({ title: "Postulación", company: "Globant" });
  });
});

describe("pasos y próxima acción", () => {
  it("con CV y guardada propone «Ya me postulé»; al marcarlo pasa a Postulada con fecha", async () => {
    const { markApplied, nextAction, trackSteps } = await import("@/lib/tracker");
    const it1 = upsertTracked({ ...job, artifact: "cv" })!;
    expect(nextAction(it1)).toEqual({ kind: "aplicar", label: "Ya me postulé" });
    markApplied(it1.id);
    const after = findTracked(job)!;
    expect(after.status).toBe("postulada");
    expect(after.appliedAt).toBeTypeOf("number");
    expect(nextAction(after)?.kind).toBe("contactar");
    const steps = trackSteps(after);
    expect(steps.find((s) => s.id === "enviada")?.state).toBe("hecho");
    expect(steps.find((s) => s.id === "responsables")?.state).toBe("alerta");
    expect(steps.map((s) => s.label)).toEqual([expect.stringMatching(/CV a medida/), expect.stringMatching(/^Enviada el /), "Responsables sin contactar"]);
  });

  it("un paso hecho fuera de Maru se registra con un clic y se puede desmarcar", async () => {
    const { nextAction, toggleStep, trackSteps } = await import("@/lib/tracker");
    const it1 = upsertTracked(job)!;
    expect(trackSteps(it1).map((s) => s.toggle)).toEqual(["hacer", "hacer", "hacer"]);
    toggleStep(it1.id, "cv");
    toggleStep(it1.id, "enviada");
    toggleStep(it1.id, "responsables");
    let now = findTracked(job)!;
    expect(now.status).toBe("postulada");
    expect(trackSteps(now).map((s) => [s.label.replace(/ el .*/, ""), s.state, s.toggle])).toEqual([
      ["CV a medida", "hecho", "deshacer"],
      ["Enviada", "hecho", "deshacer"],
      ["Responsables contactados", "hecho", "deshacer"],
    ]);
    expect(nextAction(now)).toMatchObject({ kind: "tool", to: "carta" });
    // Lo marcado a mano sobrevive a una actualización de la tarjeta, y se desmarca.
    upsertTracked({ ...job, artifact: "carta" });
    toggleStep(it1.id, "responsables");
    now = findTracked(job)!;
    expect(trackSteps(now).find((s) => s.id === "responsables")).toMatchObject({ state: "alerta", toggle: "hacer" });
    // Con el CV hecho en Maru, el paso no se puede desmarcar.
    upsertTracked({ ...job, artifact: "cv" });
    toggleStep(it1.id, "cv");
    expect(trackSteps(findTracked(job)!).find((s) => s.id === "cv")).toMatchObject({ state: "hecho", toggle: undefined });
  });

  it("guardada: CV, postulación y responsables, sin el formulario de la extensión", async () => {
    const { trackSteps } = await import("@/lib/tracker");
    const it1 = upsertTracked({ ...job, artifact: ["cv", "extension"] })!;
    expect(trackSteps(it1).map((s) => [s.id, s.label, s.state])).toEqual([
      ["cv", "CV a medida", "hecho"],
      ["enviada", "Postulación enviada", "pendiente"],
      ["responsables", "Responsables sin contactar", "pendiente"],
    ]);
  });

  it("sin CV propone adaptarlo; «Ya me postulé» no hace retroceder una entrevista", async () => {
    const { markApplied, nextAction } = await import("@/lib/tracker");
    const it1 = upsertTracked(job)!;
    expect(nextAction(it1)).toMatchObject({ kind: "tool", to: "postulacion" });
    setStatus(it1.id, "entrevista");
    markApplied(it1.id);
    expect(findTracked(job)?.status).toBe("entrevista");
  });

  it("con un responsable contactado pasa a la carta y el paso queda hecho", async () => {
    const { nextAction, setContactStatus, trackSteps, upsertInto } = await import("@/lib/tracker");
    const base = upsertInto([], { ...job, status: "postulada", artifact: "cv" })!.item;
    expect(base.appliedAt).toBeTypeOf("number");
    const withContacts = { ...base, contacts: [{ url: "https://www.linkedin.com/in/ana/", name: "Ana", role: "Head of Growth", kind: "hiring_manager", status: "pendiente" as const, at: 1 }] };
    window.localStorage.setItem("maru:tracker:v1", JSON.stringify([withContacts]));
    setContactStatus(base.id, "https://www.linkedin.com/in/ana/", "enviada");
    const now = findTracked(job)!;
    expect(trackSteps(now).find((s) => s.id === "responsables")).toMatchObject({ state: "hecho", label: "Responsables contactados: 1 de 1" });
    expect(nextAction(now)).toMatchObject({ kind: "tool", to: "carta" });
    // Una herramienta que vuelve a tocar la tarjeta no pierde los responsables ni la fecha.
    const again = upsertTracked({ ...job, artifact: "carta" })!;
    expect(again.contacts).toHaveLength(1);
    expect(again.appliedAt).toBe(now.appliedAt);
  });
});

describe("embudo de contactos (0.8.2)", () => {
  const c = (status: "pendiente" | "enviada" | "mensaje" | "respondio" | "descartado", url = "https://www.linkedin.com/in/ana/") => ({ url, name: "Ana", role: "", kind: "", status, at: 1 });
  it("«Mensaje enviado» va después de la invitación y no retrocede", () => {
    expect(mergeContacts([c("mensaje")], [c("enviada")])[0].status).toBe("mensaje");
    expect(mergeContacts([c("enviada")], [c("mensaje")])[0].status).toBe("mensaje");
    expect(mergeContacts([c("respondio")], [c("mensaje")])[0].status).toBe("respondio");
  });
  it("descartar y recuperar desde la extensión siempre pasan, y los descartados no cuentan", () => {
    expect(mergeContacts([c("enviada")], [c("descartado")])[0].status).toBe("descartado");
    expect(mergeContacts([c("descartado")], [c("pendiente")])[0].status).toBe("pendiente");
    const item = { contacts: [c("descartado"), c("enviada", "https://www.linkedin.com/in/beto/")] } as unknown as Parameters<typeof contactedCount>[0];
    expect(contactedCount(item)).toBe(1);
  });
});
