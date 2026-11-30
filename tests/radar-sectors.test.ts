import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetMemoryDb } from "@/lib/db";
import { exploreCompanies, type Explorer } from "@/lib/radar/enrich";
import { filterOptions } from "@/lib/radar/filters";
import { addSector, follow, listTargets, removeSector } from "@/lib/radar/service";
import { userId } from "@/lib/sync/server";

const uid = userId("facu@example.com");

beforeEach(() => {
  resetMemoryDb();
  vi.stubEnv("RADAR_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

describe("sectores de Mis empresas", () => {
  it("crea un sector vacío, lo muestra como filtro y lo quita sin dejar de seguir empresas", async () => {
    await follow(uid, { create: { name: "Satellogic", domain: "satellogic.com", industry: "Espacio" }, priority: "P1" });
    await addSector(uid, "Exploración espacial");
    let list = await listTargets(uid);
    expect(filterOptions(list.items, list.sectors).industries).toEqual(["Espacio", "Exploración espacial"]);

    await removeSector(uid, "espacio");
    list = await listTargets(uid);
    expect(filterOptions(list.items, list.sectors).industries).toEqual(["Exploración espacial"]);
    expect(list.items).toHaveLength(1);
    // Crear de nuevo un sector oculto lo vuelve a mostrar.
    await addSector(uid, "Espacio");
    list = await listTargets(uid);
    expect(filterOptions(list.items, list.sectors).industries).toContain("Espacio");
  });

  it("al agregar con un sector, la empresa queda etiquetada y el sector vuelve si estaba oculto", async () => {
    await addSector(uid, "Ocio");
    await removeSector(uid, "Ocio");
    const v = await follow(uid, { create: { name: "Fever", domain: "feverup.com" }, priority: "P2", tags: ["Ocio"] });
    expect(v.target.tags).toEqual(["Ocio"]);
    const list = await listTargets(uid);
    expect(list.sectors.hidden).toEqual([]);
    expect(filterOptions(list.items, list.sectors).industries).toEqual(["Ocio"]);
  });

  it("quitar un sector borra la etiqueta propia de las empresas", async () => {
    await follow(uid, { create: { name: "Fever", domain: "feverup.com" }, tags: ["Ocio"] });
    await removeSector(uid, "Ocio");
    const list = await listTargets(uid);
    expect(list.items[0].target.tags).toEqual([]);
  });

  it("valida nombres", async () => {
    await expect(addSector(uid, " ")).rejects.toThrow(/nombre del sector/);
  });
});

describe("explorar empresas nuevas", () => {
  it("descarta las que ya sigue (por nombre o dominio) y las repetidas", async () => {
    let seen: unknown = null;
    const explorer: Explorer = async (input) => {
      seen = input;
      return [
        { name: "Satellogic", domain: "satellogic.com", headquarters: "Buenos Aires", description: "Satélites.", reason: "Oficinas en Argentina." },
        { name: "INVAP", domain: "invap.com.ar", headquarters: "Bariloche, Argentina", description: "Tecnología espacial.", reason: "Sede en Argentina." },
        { name: "Invap", domain: "invap.com.ar", headquarters: null, description: "Repetida.", reason: "" },
        { name: "Innova Space", domain: null, headquarters: "Mar del Plata, Argentina", description: "Picosatélites.", reason: "Sede en Argentina." },
      ];
    };
    const input = { sector: "Espacio", prompt: "exploración espacial con oficinas en Argentina", examples: ["Satellogic"], exclude: ["Satellogic", "satellogic.com"] };
    const out = await exploreCompanies(input, explorer);
    expect(out.map((h) => h.name)).toEqual(["INVAP", "Innova Space"]);
    expect(seen).toEqual(input);
  });

  it("sin IA avisa", async () => {
    await expect(exploreCompanies({ sector: null, prompt: "x", examples: [], exclude: [] }, null)).rejects.toThrow("NO_AI");
  });
});
