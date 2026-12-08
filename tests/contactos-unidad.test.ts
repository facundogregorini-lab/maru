import { describe, expect, it } from "vitest";
import { CIERRES_MENSAJE, CIERRES_NOTA, NOTA_MAX, tipoDeRol } from "@/lib/contactos-mensajes";
import {
  MAX_CONTACTOS,
  buildSearchesV2,
  contactosEnComun,
  empresaEnPerfil,
  finalizeFichas,
  normalizarVacante,
  preseleccionar,
  recrutaOtraArea,
  requisitosDelTexto,
  verificarUnidad,
  type CardV2,
  type Ficha,
  type Fichas,
  type Vacante,
  type VacanteIASchema,
} from "@/lib/contactos2";
import type { z } from "zod";

// Caso que salió mal (08/12/2026): «Director, Global Growth Marketing & Sales Enablement» de SpaceX en Greenhouse
// (boards.greenhouse.io/spacex/jobs/8946270002). Unidad SpaceXSI (Grok / X), negocio de publicidad, Nueva York,
// trabaja con el Head of Global Advertising y exige ITAR. Maru devolvió 13 contactos y servían 1 o 2.

const AVISO_SPACEX = `Director, Global Growth Marketing & Sales Enablement
SpaceXSI is building the advertising business for Grok and X. This role sits within the Ads business and is based in New York City.
RESPONSIBILITIES: Partner with the Head of Global Advertising to build the go-to-market and sales enablement engine; own measurement, performance and growth marketing for advertisers.
BASIC QUALIFICATIONS: 10+ years of experience in advertising, ad tech or growth marketing.
ITAR REQUIREMENTS: To conform to U.S. Government export regulations, applicant must be a (i) U.S. citizen or national, (ii) U.S. lawful, permanent resident (aka green card holder), (iii) Refugee under 8 U.S.C. § 1157, or (iv) Asylee under 8 U.S.C. § 1158.`;

type VacanteIA = z.infer<typeof VacanteIASchema>;

/** Lo que devolvería la IA para el aviso (sin los requisitos: los lee el código). */
const leidaSpacex: VacanteIA = {
  empresa: "SpaceX",
  puesto: "Director, Global Growth Marketing & Sales Enablement",
  nivel: "head_director",
  area: "growth marketing",
  equipo: "Global Advertising",
  sedes: ["New York City, NY"],
  coordina_con: ["Head of Global Advertising", "Sales"],
  partners: [],
  fecha_publicacion: "",
  idioma_vacante: "en",
  pais_empresa: "Estados Unidos",
  unidad: "SpaceXSI",
  unidad_alias: ["SpaceX Super Intelligence", "SpaceXAI", "xAI", "Grok", "X Ads"],
  otras_unidades: ["Starlink", "Starshield", "SpaceX", "Starship"],
  empresas_linkedin: ["xAI", "X", "SpaceX"],
  ciudad: "New York City",
  reporta_a: "Head of Global Advertising",
  palabras_area: ["advertising", "ads", "ad tech", "measurement", "ad sales"],
  requisitos: [],
  keywords: {
    hiring_manager: '"head of global advertising" OR "global head of advertising" OR "head of advertising"',
    liderazgo: '"head of advertising" OR "VP advertising" OR "ads revenue" OR "head of ad sales" OR "ad tech"',
    equipo: 'advertising OR "ad tech" OR "ads measurement" OR "ad sales"',
    recruiting: '"GTM recruiter" OR "sales recruiter" OR "marketing recruiter"',
  },
};
const spacex = normalizarVacante(leidaSpacex, AVISO_SPACEX);

const card = (slug: string, texto: string, busqueda: CardV2["busqueda"], empresaActual = true): CardV2 => ({ url: `https://www.linkedin.com/in/${slug}/`, texto, busqueda, empresaActual });

const cardsSpacex: CardV2[] = [
  card("robert-pietsch", "Robert Pietsch · 3.er+ · Head of Global Advertising at X · New York, NY · Conectar", "hiring_manager"),
  card("carly-sotura", "Carly Sotura · 2.º · Global Head of Ad Tech Solutions at xAI · New York City Metropolitan Area · Conectar", "liderazgo"),
  card("marco-botero", "Marco Botero · 2.º · Senior MD Canada & LatAm, Advertising Revenue at SpaceX Super Intelligence · Miami, FL · Conectar · Ana Ruiz y 9 contactos más en común", "liderazgo"),
  card("paulo-esperandio", "Paulo Esperandio · 2.º · Director, Starlink Consumer LATAM at SpaceX · Miami, FL · Conectar", "liderazgo"),
  card("joshua-caruso", "Joshua Caruso · 3.er+ · Enterprise Sales, Starlink | SpaceX · Los Angeles, CA · Conectar", "equipo"),
  card("zahi-lawand", "Zahi Lawand · 2.º · Ads Partnerships Lead, SpaceXAI · New York, NY · Conectar", "equipo"),
  card("brian-gomez", "Brian Gomez · 2.º · Account Executive · New York, NY · Conectar", "equipo"),
  card("jennifer-harman", "Jennifer Harman · 2.º · Recruiting Lead, Finance & Procurement at SpaceX · Hawthorne, CA · Conectar", "recruiting_liderazgo"),
  card("dana-ruiz", "Dana Ruiz · 2.º · Technical Recruiter at xAI · Palo Alto, CA · Conectar", "recruiting"),
  card("sam-lee", "Sam Lee · 3.er+ · GTM Recruiter, Ads at xAI · New York, NY · Conectar", "recruiting"),
  card("starlink-recruiter", "Kim Park · 2.º · GTM Recruiter, Starlink at SpaceX · Redmond, WA · Conectar", "recruiting"),
  card("hugo-veltman", "Hugo Veltman · 3.er+ · Talent Acquisition · Culinaire Staffing · New York, NY · Conectar", "recruiting"),
];

const ficha = (slug: string, rol: Ficha["rol"], extra: Partial<Ficha> = {}): Ficha => ({
  url: `https://www.linkedin.com/in/${slug}/`,
  nombre: slug
    .split("-")
    .map((w) => w[0].toUpperCase() + w.slice(1))
    .join(" "),
  cargo: cardsSpacex.find((x) => x.url.includes(slug))?.texto.split(" · ")[2] || "",
  sede: "New York, NY",
  grado: "2",
  rol,
  confianza: "media",
  senales: ["Cargo actual en la tarjeta"],
  trayectoria: "",
  vinculo: "Sin vínculo directo",
  contactos_en_comun: [],
  solo_via_oficial: false,
  angulo: "",
  pitch: "Scaled ad revenue 3x at Mercado Ads with incrementality measurement.",
  cuerpo: "At Mercado Ads I grew advertiser revenue 3x in two years and built the measurement stack advertisers used to prove performance.",
  recomendado: true,
  ...extra,
});
const contexto = { antiguedad: "", posts: "", caminos: "", orden_notas: "" };

describe("lectura del aviso (SpaceX)", () => {
  it("lee ITAR sin depender de la IA y deja la unidad, la ciudad, a quién reporta y las palabras del área", () => {
    expect(spacex.requisitos).toEqual([expect.objectContaining({ tipo: "itar", pais: "US" })]);
    expect(spacex.requisitos[0].texto).toMatch(/export regulations/);
    expect(spacex).toMatchObject({ unidad: "SpaceXSI", ciudad: "New York City", reporta_a: "Head of Global Advertising" });
    // La empresa misma no es «otra unidad» ni «otro empleador».
    expect(spacex.otras_unidades).toEqual(["Starlink", "Starshield", "Starship"]);
    expect(spacex.empresas_linkedin).toEqual(["xAI", "X"]);
  });
  it("busca primero a quien sería el hiring manager, con las palabras de la unidad y no las del marketing en general", () => {
    const { busquedas } = buildSearchesV2(spacex);
    expect(busquedas.map((b) => b.tipo)).toEqual(["primer_grado", "hiring_manager", "liderazgo", "equipo", "recruiting", "recruiting_liderazgo"]);
    const hm = busquedas.find((b) => b.tipo === "hiring_manager")!;
    expect(new URL(hm.urlEmpresa).searchParams.get("keywords")).toContain('"head of global advertising"');
    expect(busquedas.find((b) => b.tipo === "liderazgo")!.keywords).toMatch(/advertising/);
    // Las extensiones anteriores a la 0.8.6 no la conocen.
    expect(buildSearchesV2(spacex, { hiringManager: false }).busquedas.map((b) => b.tipo)).not.toContain("hiring_manager");
  });
  it("sin el cargo en keywords, usa reporta_a tal cual", () => {
    const hm = buildSearchesV2({ ...spacex, keywords: { ...spacex.keywords, hiring_manager: "" } }).busquedas.find((b) => b.tipo === "hiring_manager")!;
    expect(hm.keywords).toBe('"Head of Global Advertising"');
  });
});

describe("requisitos que dejan afuera", () => {
  it("ciudadanía, residencia, clearance y avisos sin sponsorship", () => {
    expect(requisitosDelTexto("Applicants must be a U.S. citizen to be considered.").map((r) => r.tipo)).toEqual(["ciudadania"]);
    expect(requisitosDelTexto("Must be a US citizen or permanent resident.").map((r) => r.tipo)).toEqual(["residencia"]);
    expect(requisitosDelTexto("Active Secret security clearance required. We are unable to sponsor visas for this role.").map((r) => r.tipo)).toEqual(["clearance", "sin_sponsorship"]);
    expect(requisitosDelTexto("We value our customers and their growth. Remote friendly.")).toEqual([]);
  });
});

describe("verificación (SpaceX)", () => {
  it("unidad: alias o palabras del área confirman; otra unidad descarta, aunque sea del área", () => {
    expect(verificarUnidad("Senior MD, Advertising Revenue at SpaceX Super Intelligence", spacex).estado).toBe("confirmada");
    expect(verificarUnidad("Head of Global Advertising at X", spacex).estado).toBe("confirmada");
    expect(verificarUnidad("Director, Starlink Consumer LATAM at SpaceX", spacex)).toEqual({ estado: "otra_unidad", unidad: "Starlink" });
    expect(verificarUnidad("Account Executive · New York", spacex).estado).toBe("no_verificada");
  });
  it("recruiters de otra área afuera; un recruiter sin área sirve", () => {
    expect(recrutaOtraArea("Recruiting Lead, Finance & Procurement at SpaceX", spacex)).toBe(true);
    expect(recrutaOtraArea("Technical Recruiter at xAI", spacex)).toBe(true);
    expect(recrutaOtraArea("GTM Recruiter, Ads at xAI", spacex)).toBe(false);
    expect(recrutaOtraArea("Talent Acquisition Partner", spacex)).toBe(false);
  });
  it("el perfil leído desmiente a quien hoy trabaja en otra empresa", () => {
    expect(empresaEnPerfil("Brian Gomez\nAccount Executive\nNew York\n\n## Experiencia\nAccount Executive\nOracle Advertising · Full-time\n2021 - Present", ["SpaceX", "xAI"])).toBe(false);
    expect(empresaEnPerfil("Marco Botero\nSenior MD\n\n## Experiencia\nSenior MD Canada & LatAm\nSpaceX · Full-time\nene. 2025 - actualidad", ["SpaceX", "xAI"])).toBe(true);
    expect(empresaEnPerfil("Sin experiencia leída", ["SpaceX"])).toBeNull();
  });
  it("cuenta los contactos en común", () => {
    expect(contactosEnComun("Ana Ruiz y 9 contactos más en común")).toBe(10);
    expect(contactosEnComun("Ana Ruiz, Leo Paz y 1 contacto más en común")).toBe(3);
    expect(contactosEnComun("12 mutual connections")).toBe(12);
    expect(contactosEnComun("Head of Growth")).toBe(0);
  });
  it("la preselección saca a Starlink y a recruiting de finanzas o técnico, y abre primero al hiring manager", () => {
    const pre = preseleccionar(spacex, cardsSpacex);
    const fuera = Object.fromEntries(pre.descartadas.map((d) => [d.url.split("/")[4], d.motivo]));
    expect(fuera["paulo-esperandio"]).toBe("trabaja en Starlink, otra unidad de SpaceX");
    expect(fuera["joshua-caruso"]).toMatch(/Starlink/);
    expect(fuera["starlink-recruiter"]).toMatch(/Starlink/);
    expect(fuera["jennifer-harman"]).toBe("recluta para otra área");
    expect(fuera["dana-ruiz"]).toBe("recluta para otra área");
    expect(pre.validas.map((x) => x.url.split("/")[4])).toEqual(expect.arrayContaining(["robert-pietsch", "carly-sotura", "marco-botero", "zahi-lawand", "sam-lee"]));
    expect(pre.abrir[0]).toBe("https://www.linkedin.com/in/robert-pietsch/");
    // Sin la empresa ni la unidad a la vista, queda más abajo que quien sí las muestra.
    const score = (slug: string) => pre.validas.find((x) => x.url.includes(slug))!.score;
    expect(score("hugo-veltman")).toBeLessThan(score("sam-lee"));
    expect(score("brian-gomez")).toBeLessThan(score("zahi-lawand"));
  });
});

describe("fichas (SpaceX)", () => {
  const pre = preseleccionar(spacex, cardsSpacex);
  const perfiles = [
    { url: "https://www.linkedin.com/in/brian-gomez/", texto: "Brian Gomez\nAccount Executive\nNew York\n\n## Experiencia\nAccount Executive\nOracle Advertising · Full-time\n2021 - Present" },
    { url: "https://www.linkedin.com/in/hugo-veltman/", texto: "Hugo Veltman\nTalent Acquisition\nNew York\n\n## Experiencia\nRecruiter\nCulinaire Staffing · Full-time" },
  ];
  // La IA puede insistir con gente que no va: el código la saca igual.
  const fichas: Fichas = {
    contexto,
    contactos: [
      ficha("robert-pietsch", "hiring_manager"),
      ficha("carly-sotura", "lider_area"),
      ficha("marco-botero", "lider_area", { contactos_en_comun: ["Ana Ruiz"] }),
      ficha("paulo-esperandio", "lider_area"),
      ficha("joshua-caruso", "lider_area"),
      ficha("jennifer-harman", "recruiting_liderazgo"),
      ficha("sam-lee", "recruiting"),
      ficha("zahi-lawand", "par"),
      ficha("brian-gomez", "lider_area"),
      ficha("hugo-veltman", "recruiting"),
    ],
  };
  // Las tarjetas que la extensión manda a /fichas son las válidas de la preselección (las de Starlink no llegan),
  // pero se prueban también con todas, por si la IA las devuelve.
  const out = finalizeFichas(fichas, { vacante: spacex, tarjetas: cardsSpacex, perfiles });
  const slugs = out.contactos.map((x) => x.url.split("/")[4]);

  it("no sale nadie de Starlink, ni recruiting de finanzas, ni quien trabaja en otra empresa", () => {
    expect(slugs).not.toEqual(expect.arrayContaining(["paulo-esperandio"]));
    for (const s of ["paulo-esperandio", "joshua-caruso", "jennifer-harman", "brian-gomez", "hugo-veltman"]) expect(slugs).not.toContain(s);
    expect(pre.validas.some((x) => /starlink/i.test(x.texto))).toBe(false);
  });
  it("salen los de Ads de X / SpaceXAI, con el hiring manager primero", () => {
    expect(slugs[0]).toBe("robert-pietsch");
    expect(slugs).toEqual(expect.arrayContaining(["robert-pietsch", "carly-sotura", "marco-botero", "zahi-lawand", "sam-lee"]));
    expect(out.contactos.length).toBeLessThanOrEqual(MAX_CONTACTOS);
    expect(out.contactos.every((x) => x.verificado)).toBe(true);
  });
  it("cada ficha dice en una línea por qué la recomienda", () => {
    const de = (slug: string) => out.contactos.find((x) => x.url.includes(slug))!;
    expect(de("robert-pietsch").porque).toBe("Es Head of Global Advertising, a quien reporta el puesto · en SpaceXSI · New York City");
    expect(de("marco-botero").porque).toBe("Lidera el área del puesto · en SpaceXSI · 2.º grado, 10 contactos en común");
    expect(de("zahi-lawand").porque).toMatch(/^Del mismo equipo, para pedir un referido · en SpaceXSI/);
  });
  it("un mensaje distinto por tipo de contacto, siempre con «ya apliqué» y dentro del límite", () => {
    for (const c of out.contactos) {
      const tipo = tipoDeRol(c.rol);
      expect(c.nota.length).toBeLessThanOrEqual(NOTA_MAX);
      expect(c.nota).toContain("I just applied for the Director, Global Growth Marketing & Sales Enablement role.");
      expect(c.nota.endsWith(CIERRES_NOTA[tipo].en)).toBe(true);
      expect(c.mensaje.endsWith(CIERRES_MENSAJE[tipo].en)).toBe(true);
      expect(c.mensaje).toMatch(/already applied/);
    }
    const de = (slug: string) => out.contactos.find((x) => x.url.includes(slug))!;
    expect(de("robert-pietsch").nota).toMatch(/15-min chat/);
    expect(de("sam-lee").nota).toMatch(/share anything else/);
    expect(de("zahi-lawand").nota).toMatch(/referral/);
    expect(new Set(out.contactos.map((x) => x.nota.split(". ").pop())).size).toBeGreaterThan(1);
  });
  it("si no se puede confirmar la unidad, nunca es líder: queda «no verificado» y sólo completa si faltan", () => {
    const dudosa = finalizeFichas({ contexto, contactos: [ficha("brian-gomez", "lider_area")] }, { vacante: spacex, tarjetas: cardsSpacex, perfiles: [] });
    expect(dudosa.contactos[0]).toMatchObject({ verificado: false, confianza: "baja" });
    expect(["hiring_manager", "lider_area", "jefe_directo"]).not.toContain(dudosa.contactos[0].rol);
    expect(dudosa.contactos[0].porque).toMatch(/no pudimos confirmar que esté en SpaceXSI/);
    expect(out.contactos.some((x) => x.url.includes("brian-gomez"))).toBe(false);
  });
});

/* ---------- Casos simples: empresas chicas, de una sola unidad ---------- */

const rebill: Vacante = {
  empresa: "Rebill",
  puesto: "Growth Manager",
  nivel: "manager",
  area: "growth",
  equipo: "Growth",
  sedes: ["Buenos Aires"],
  coordina_con: [],
  partners: ["Meta", "Google"],
  fecha_publicacion: "hace 3 días",
  idioma_vacante: "es",
  pais_empresa: "Argentina",
  keywords: { liderazgo: '"head of growth" OR CMO OR "VP marketing"', equipo: 'growth OR "performance marketing"', recruiting: '"talent acquisition" OR recruiter' },
};

const acme = normalizarVacante(
  {
    ...rebill,
    empresa: "Acme Analytics",
    puesto: "Marketing Manager",
    nivel: "ic",
    area: "product marketing",
    equipo: "",
    sedes: ["Austin, TX"],
    idioma_vacante: "en",
    pais_empresa: "Estados Unidos",
    unidad: "Acme Analytics",
    unidad_alias: [],
    otras_unidades: [],
    empresas_linkedin: [],
    ciudad: "Austin",
    reporta_a: "VP Marketing",
    palabras_area: ["product marketing", "positioning"],
    requisitos: [],
    keywords: { hiring_manager: '"VP marketing" OR "VP of marketing"', liderazgo: '"VP marketing" OR CMO', equipo: '"product marketing"', recruiting: "recruiter" },
  },
  "Acme Analytics is hiring a Marketing Manager in Austin. You will report to our VP Marketing.",
);

describe("casos simples (una sola unidad)", () => {
  it("una vacante guardada antes del 08/12 (sin los campos nuevos) busca como siempre, sin hiring manager", () => {
    expect(buildSearchesV2(rebill).busquedas.map((b) => b.tipo)).toEqual(["primer_grado", "liderazgo", "equipo", "recruiting"]);
  });
  it("si la unidad es la empresa misma, no hay unidad: nadie queda «no verificado» por eso", () => {
    expect(acme.unidad).toBe("");
    expect(buildSearchesV2(acme).busquedas.map((b) => b.tipo)).toEqual(["primer_grado", "hiring_manager", "liderazgo", "equipo", "recruiting"]);
    const cards = [
      card("vera", "Vera Lund · 2.º · VP Marketing · Austin, TX · Conectar", "hiring_manager"),
      card("pablo", "Pablo Ruiz · 3.er+ · Product Marketing Manager · Austin, TX · Conectar", "equipo"),
      card("rita", "Rita Gómez · 2.º · Recruiter · Remote · Conectar", "recruiting"),
    ];
    const pre = preseleccionar(acme, cards);
    expect(pre.descartadas).toEqual([]);
    const out = finalizeFichas(
      { contexto, contactos: [ficha("vera", "hiring_manager"), ficha("pablo", "par"), ficha("rita", "recruiting")] },
      { vacante: acme, tarjetas: cards, perfiles: [] },
    );
    expect(out.contactos[0].url).toContain("/vera/");
    expect(out.contactos.map((x) => [x.url.split("/")[4], x.rol, x.verificado])).toEqual(
      expect.arrayContaining([
        ["vera", "hiring_manager", true],
        ["rita", "recruiting", true],
        ["pablo", "par", true],
      ]),
    );
    expect(out.contactos[0].porque).toBe("Es VP Marketing, a quien reporta el puesto · Austin · 2.º grado");
  });
  it("en una empresa argentina escribe en español con voseo y el cierre de su tipo", () => {
    const cards = [
      card("ana", "Ana Pérez · 2.º · Head of Growth en Rebill · Buenos Aires, Argentina · Conectar", "liderazgo"),
      card("leo", "Leo Díaz · 2.º · Talent Acquisition en Rebill · Buenos Aires, Argentina · Conectar", "recruiting"),
    ];
    const out = finalizeFichas({ contexto, contactos: [ficha("ana", "lider_area"), ficha("leo", "recruiting")] }, { vacante: rebill, tarjetas: cards, perfiles: [] });
    expect(out.contactos.map((x) => [x.idioma, x.variante])).toEqual([
      ["es", "voseo"],
      ["es", "voseo"],
    ]);
    expect(out.contactos[0].nota).toMatch(/^Hola Ana, acabo de postularme a Growth Manager\. .*¿Charlamos 15 minutos\? Feliz de aportar al proceso\.$/);
    expect(out.contactos[1].nota.endsWith(CIERRES_NOTA.recruiter.es)).toBe(true);
    expect(out.contactos.every((x) => x.verificado)).toBe(true);
  });
});
