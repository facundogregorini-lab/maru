import { describe, expect, it } from "vitest";
import { NOTA_MAX } from "@/lib/contactos-mensajes";
import {
  MUCHOS_COMUNES,
  fichasBlocks,
  finalizeFichas,
  partesDeTarjeta,
  puntosComunes,
  type CardV2,
  type Ficha,
  type Fichas,
  type Vacante,
} from "@/lib/contactos2";

// Casos que salieron mal el 08/12/2026, revisados con la persona:
// - ARQ, «Head of Growth - Argentina» (jobs.ashbyhq.com/ARQ): el par de Buenos Aires con 97 contactos en común y los
//   fundadores quedaron sólo en el texto del contexto; las fichas fueron para pares de Londres y Portugal.
// - Anthropic, «Customer Marketing Lead, Startups Program»: las notas salían cortadas («Ex-founder (Tucán.»).
// En los dos, la extensión no abrió ningún perfil (LinkedIn dejó de usar h1: ver tests/extension-linkedin.test.ts).
// Personas con nombres inventados; los cargos y la cantidad de contactos en común son los del caso.

const arq: Vacante = {
  empresa: "ARQ",
  puesto: "Head of Growth - Argentina",
  nivel: "head_director",
  area: "growth",
  equipo: "Growth",
  sedes: ["Buenos Aires"],
  coordina_con: ["founders", "global growth teams", "performance marketing", "creative"],
  partners: [],
  fecha_publicacion: "",
  idioma_vacante: "en",
  pais_empresa: "",
  ciudad: "Buenos Aires",
  palabras_area: ["growth", "acquisition", "brand"],
  keywords: { liderazgo: '"head of growth" OR CMO OR "VP marketing"', equipo: 'growth OR "user acquisition"', recruiting: '"talent acquisition" OR recruiter' },
};

const c = (slug: string, texto: string, busqueda: CardV2["busqueda"]): CardV2 => ({ url: `https://www.linkedin.com/in/${slug}/`, texto, busqueda, empresaActual: true });

const cards: CardV2[] = [
  c("paulo-p", "Paulo P. · 2.º · Head of Growth | Performance Marketing Leader | ex-Uber, Revolut · Londres, Inglaterra, Reino Unido · Javier, Sofía y 28 contactos más en común", "liderazgo"),
  c("fernando-t", "Fernando T. · 2.º · Co-founder & CEO at ARQ · Ciudad de México · Ana María y 4 contactos más en común", "equipo"),
  c("francisco-c", "Francisco C. · 2.º · Growth at ARQ · Buenos Aires, Argentina · Matías, Esteban y 95 contactos más en común", "liderazgo"),
  c("gaston-r", "Gastón R. · 2.º · Growth & Data @ ARQ · Reino Unido · Juan, Ignacio y 18 contactos más en común", "equipo"),
  c("dario-b", "Darío B. · 2.º · Growth Lead at ARQ (formerly DolarApp) | ex-P&G · Reino Unido · Nadia, Tomás y 3 contactos más en común", "liderazgo"),
  c("danielle-p", "Danielle P. · 2.º · Growth @ ARQ | Ex-Uber | Ex-Revolut · Portugal · María, Gastón y 3 contactos más en común", "equipo"),
  c("kelsey-m", "Kelsey M. · 2.º · Recruitment Lead at ARQ (Ex-Revolut) · Nueva York · Lucía, Mónica y 10 contactos más en común", "recruiting"),
];

const ficha = (slug: string, rol: Ficha["rol"], extra: Partial<Ficha> = {}): Ficha => ({
  url: `https://www.linkedin.com/in/${slug}/`,
  nombre: cards.find((x) => x.url.includes(slug))!.texto.split(" · ")[0],
  cargo: cards.find((x) => x.url.includes(slug))!.texto.split(" · ")[2],
  sede: "",
  grado: "2",
  rol,
  confianza: "media",
  senales: ["Cargo actual en la tarjeta"],
  trayectoria: "",
  vinculo: "Sin vínculo directo",
  contactos_en_comun: [],
  solo_via_oficial: false,
  angulo: "",
  pitch: "Led global growth at Fever with a 70+ person team.",
  cuerpo: "At Mercado Libre I led online marketing for the fintech payments units and built an attribution model calibrated with incrementality tests.",
  recomendado: false,
  ...extra,
});
const contexto: Fichas["contexto"] = { antiguedad: "Sin datos.", posts: "Sin posts.", caminos: "Sin caminos.", orden_notas: "Primero Paulo." };
const slug = (url: string) => url.split("/")[4];

describe("caso ARQ: referidos y fundadores (08/12/2026)", () => {
  it("contactos en común: 97 pesa más que 10, sin pasar por encima del cargo", () => {
    expect(puntosComunes(0)).toBe(0);
    expect(puntosComunes(97)).toBeGreaterThan(puntosComunes(10));
    expect(puntosComunes(10)).toBeGreaterThan(puntosComunes(1));
    expect(puntosComunes(1000)).toBeLessThanOrEqual(25);
  });

  it("cada tarjeta se puede elegir en la parte que le corresponde, no sólo en la de su búsqueda", () => {
    const partes = (s: string) => partesDeTarjeta(cards.find((x) => x.url.includes(s))!);
    // Un par que salió de la búsqueda de liderazgo («Growth at ARQ», 97 en común) ahora puede ser referido.
    expect(partes("francisco-c")).toEqual(["decide", "referidos"]);
    expect(partes("dario-b")).toEqual(["decide", "referidos"]);
    // Un fundador que salió de la búsqueda del equipo puede ser de «quién decide».
    expect(partes("fernando-t")).toEqual(["decide", "referidos"]);
    // Un Head con 30 en común también sirve para un referido; recruiting nunca.
    expect(partes("paulo-p")).toEqual(["decide", "referidos"]);
    expect(partes("kelsey-m")).toEqual(["decide"]);
    expect(partes("danielle-p")).toEqual(["referidos"]);
    expect(MUCHOS_COMUNES).toBe(15);
  });

  it("en el pedido de referidos, el par de Buenos Aires ya no es sólo contexto", () => {
    const text = (fichasBlocks({ vacante: arq, tarjetas: cards, perfiles: [], posts: [], textoVacante: "x", profile: undefined, parte: "referidos" }) as { text?: string }[]).map((b) => b.text || "").join("\n");
    expect(text).toMatch(/francisco-c\/" busqueda="liderazgo"(?![^>]*solo_contexto)/);
    expect(text).toMatch(/kelsey-m\/" busqueda="recruiting"[^>]*solo_contexto="si"/);
  });

  it("el par de la sede con 97 en común queda primero entre los referidos", () => {
    const fichas: Fichas = {
      contexto,
      contactos: [ficha("gaston-r", "par"), ficha("dario-b", "par"), ficha("danielle-p", "par"), ficha("francisco-c", "par")],
    };
    const out = finalizeFichas(fichas, { vacante: arq, tarjetas: cards, perfiles: [], parte: "referidos" });
    const pares = out.contactos.filter((x) => x.grupo === "pares").map((x) => slug(x.url));
    expect(pares[0]).toBe("francisco-c");
    expect(out.contactos.find((x) => x.url.includes("francisco-c"))!.porque).toMatch(/Buenos Aires · 2\.º grado, 97 contactos en común/);
  });

  it("el CEO fundador que salió de la búsqueda del equipo entra en «quién decide»", () => {
    const fichas: Fichas = {
      contexto,
      contactos: [ficha("paulo-p", "hiring_manager"), ficha("fernando-t", "lider_area", { senales: ["Co-founder & CEO at ARQ"] }), ficha("kelsey-m", "recruiting_liderazgo")],
    };
    const out = finalizeFichas(fichas, { vacante: arq, tarjetas: cards, perfiles: [], parte: "decide" });
    const ceo = out.contactos.find((x) => x.url.includes("fernando-t"))!;
    expect(ceo).toMatchObject({ grupo: "decide", rol: "lider_area" });
    expect(out.contactos.map((x) => slug(x.url))).toEqual(expect.arrayContaining(["paulo-p", "fernando-t", "kelsey-m"]));
  });

  it("las notas no quedan cortadas en una preposición ni en un nombre propio", () => {
    const fichas: Fichas = {
      contexto,
      contactos: [
        ficha("gaston-r", "par", { pitch: "Built incrementality-calibrated attribution at Mercado Libre for the fintech payments units." }),
        ficha("danielle-p", "par", { pitch: "Led growth across 4 regions with a 70+ person team at Fever and a nine-figure budget." }),
      ],
    };
    for (const f of finalizeFichas(fichas, { vacante: arq, tarjetas: cards, perfiles: [] }).contactos) {
      expect(f.nota.length).toBeLessThanOrEqual(NOTA_MAX);
      expect(f.pitch).not.toMatch(/\b(at|with|for|the|a)\.$|Mercado\.$/);
    }
  });
});
