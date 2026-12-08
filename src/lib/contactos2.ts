import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { linkedinSearchUrl, profileUrl } from "./contactos";
import { IDIOMAS, VARIANTES, armarMensaje, armarNota, elegirIdioma, tipoDeRol, type Idioma, type IdiomaElegido } from "./contactos-mensajes";
import { ProfileSchema } from "./schemas";

/**
 * «Contactos de la vacante», versión 2 (extensión 0.6.0). La extensión busca en el LinkedIn de la persona (su sesión,
 * su navegador) y este módulo arma lo que pasa en el servidor:
 * 1. `buildSearchesV2`: las búsquedas a partir de la vacante leída por la IA (1.er grado, liderazgo, equipo, recruiting
 *    según el nivel y posts).
 * 2. `preseleccionar`: sin IA, descarta a quien no trabaja hoy en la empresa y a RR. HH. que no recluta, puntúa y
 *    elige qué perfiles abrir (como mucho `MAX_PROFILES`).
 * 3. `finalizeFichas`: valida lo que devuelve la IA: sólo personas vistas, 1.er grado arriba, sin «líder» sin señales,
 *    notas dentro del límite, 5 recomendados y hasta 8 alternativos.
 * 4. Referidos internos (0.8.1): la extensión abre «contactos en común» de los dos líderes y los dos recruiters
 *    principales (tarjetas `contacto_lider` y `contacto_recruiting`, con `conoce`). `grupoDe` reparte cada ficha en
 *    las tres pestañas: quién decide, recruiting y referidos internos (que te presenten, que te refieran y pares).
 * Nunca se envía nada a LinkedIn desde el servidor. Las rutas de la 0.5.x (`contactos.ts`) siguen como estaban.
 */

type Block = Anthropic.Beta.BetaContentBlockParam;

export const BUSQUEDAS = ["primer_grado", "hiring_manager", "liderazgo", "equipo", "recruiting", "recruiting_liderazgo", "contacto_lider", "contacto_recruiting"] as const;
export type Busqueda = (typeof BUSQUEDAS)[number];
/** Tarjetas de «contactos en común» con un líder o un recruiter: son contactos tuyos, de cualquier empresa. */
export const BUSQUEDAS_COMUNES: Busqueda[] = ["contacto_lider", "contacto_recruiting"];
export const ROLES = ["puede_referirte", "hiring_manager", "lider_area", "jefe_directo", "equipo", "recruiting", "recruiting_liderazgo", "puede_presentarte", "par"] as const;
export type Rol = (typeof ROLES)[number];
export const NIVELES = ["ic", "manager", "head_director", "vp_c"] as const;

/**
 * Pocos y buenos (2026-12-08): como mucho 6 fichas en total, elegidas por puntaje (`puntaje`) con un tope por grupo
 * (`TOPE_GRUPO`). Antes eran hasta 18 y la mitad era relleno. Las 3 primeras van como recomendadas.
 */
export const MAX_CONTACTOS = 6;
export const MAX_RECOMENDADOS = 3;
/** Perfiles que la extensión abre para leerlos completos: cada uno es una navegación más en LinkedIn. */
export const MAX_PROFILES = 10;
export const MAX_TARJETAS = 70;
/** Contactos tuyos que conocen a un líder o a un recruiter: como mucho estos, además de las demás tarjetas. */
export const MAX_COMUNES = 12;
const MAX_PAGE_TEXT = 12000;

/* ---------- 1. Vacante y búsquedas ---------- */

/** Requisitos del aviso que dejan afuera a candidatos (2026-12-08): se avisan antes de proponer contactos. */
export const REQUISITOS = ["ciudadania", "residencia", "itar", "clearance", "sin_sponsorship", "presencial"] as const;
export const RequisitoSchema = z.object({
  tipo: z.enum(REQUISITOS),
  pais: z.string().describe("Código ISO de dos letras del país al que se refiere (US, AR…); '' si no aplica"),
  texto: z.string().describe("La frase del aviso, copiada y corta"),
});
export type Requisito = z.infer<typeof RequisitoSchema>;

/** Lo que la IA lee de la vacante. Los campos de 2026-12-08 (unidad en adelante) tienen valor por defecto en los pedidos. */
const vacanteBase = {
  empresa: z.string().describe("Empresa que contrata, como se la conoce (sin S.A., Inc., PBC…). '' si no se puede saber."),
  puesto: z.string().describe("Título exacto del puesto, tal como figura"),
  nivel: z.enum(NIVELES),
  area: z.string().describe("Área, en dos o tres palabras"),
  equipo: z.string().describe("Equipo concreto si el texto lo nombra; '' si no"),
  sedes: z.array(z.string()).describe("Ciudades o países donde se puede trabajar, tal como figuran"),
  coordina_con: z.array(z.string()).describe("Áreas o roles con los que va a trabajar según el texto"),
  partners: z.array(z.string()).describe("Empresas, productos o plataformas clave que nombra"),
  fecha_publicacion: z.string().describe("Lo que dice la página sobre cuándo se publicó; '' si no lo dice"),
  idioma_vacante: z.enum(IDIOMAS).describe("Idioma en que está escrita la vacante"),
  pais_empresa: z.string().describe("País de la empresa (casa matriz), en español; '' si no se sabe"),
};
const vacanteUnidad = {
  unidad: z.string().describe("Unidad de negocio, subsidiaria o producto que contrata dentro de la empresa; '' si la empresa tiene una sola o no lo dice"),
  unidad_alias: z.array(z.string()).describe("Otros nombres con que la gente de esa unidad la nombra en LinkedIn (productos, marcas)"),
  otras_unidades: z.array(z.string()).describe("Otras unidades o negocios de la misma empresa que no son los del puesto; [] si no aplica"),
  empresas_linkedin: z.array(z.string()).describe("Otros empleadores con que figura en LinkedIn la gente de la unidad (subsidiaria, empresa absorbida); [] si no hay"),
  ciudad: z.string().describe("Ciudad base del puesto; '' si es remoto o no lo dice"),
  reporta_a: z.string().describe("Cargo al que reporta o con el que trabaja directo, tal como figura; '' si no lo dice"),
  palabras_area: z.array(z.string()).describe("3 a 6 palabras clave del área, en el idioma de LinkedIn"),
  requisitos: z.array(RequisitoSchema).describe("Requisitos que descartan candidatos; [] si no hay"),
};
const keywordsBase = {
  liderazgo: z.string().describe("Cargos senior del área (y de la unidad, si hay) unidos con OR, sin la empresa"),
  equipo: z.string().describe("Palabras del área y del equipo unidas con OR, sin la empresa"),
  recruiting: z.string().describe("Tipos de recruiter del área unidos con OR, sin la empresa"),
};
const hiringManagerKeywords = z.string().describe("Variantes del cargo al que reporta el puesto unidas con OR, sin la empresa; '' si no se sabe");

/** Lo que devuelve la IA en /plan: todos los campos son obligatorios. */
export const VacanteIASchema = z.object({ ...vacanteBase, ...vacanteUnidad, keywords: z.object({ ...keywordsBase, hiring_manager: hiringManagerKeywords }) });

/** La vacante en los pedidos: las extensiones guardan la que leyó /plan, y las búsquedas viejas no traen lo nuevo. */
export const VacanteSchema = z.object({
  ...vacanteBase,
  unidad: vacanteUnidad.unidad.default(""),
  unidad_alias: vacanteUnidad.unidad_alias.default([]),
  otras_unidades: vacanteUnidad.otras_unidades.default([]),
  empresas_linkedin: vacanteUnidad.empresas_linkedin.default([]),
  ciudad: vacanteUnidad.ciudad.default(""),
  reporta_a: vacanteUnidad.reporta_a.default(""),
  palabras_area: vacanteUnidad.palabras_area.default([]),
  requisitos: vacanteUnidad.requisitos.default([]),
  keywords: z.object({ ...keywordsBase, hiring_manager: hiringManagerKeywords.default("") }),
});
/** Los campos nuevos son opcionales: las vacantes guardadas antes del 08/12/2026 no los traen. */
export type Vacante = z.input<typeof VacanteSchema>;

export const PlanV2RequestSchema = z.object({
  page: z.object({ url: z.string().max(2000), title: z.string().max(500), text: z.string().max(20000) }),
  postulacion: z.object({ empresa: z.string().max(200), puesto: z.string().max(300) }).optional(),
});
export type PlanV2Request = z.infer<typeof PlanV2RequestSchema>;

const attr = (s: string) => s.replace(/"/g, "'");
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

export function planV2Blocks(body: PlanV2Request): Block[] {
  return [
    {
      type: "text",
      text: [
        ...(body.postulacion ? [`<postulacion_en_maru empresa="${attr(body.postulacion.empresa)}" puesto="${attr(body.postulacion.puesto)}" />`] : []),
        `<pagina url="${attr(body.page.url)}" titulo="${attr(body.page.title)}">\n${body.page.text.slice(0, MAX_PAGE_TEXT)}\n</pagina>`,
        "Leé la vacante y armá las búsquedas.",
      ].join("\n\n"),
    },
  ];
}

/**
 * Requisitos que se leen sin IA (2026-12-08), para no depender sólo del modelo: ITAR, ciudadanía o residencia de
 * EE. UU., clearance y avisos que no patrocinan visa. Los de la IA se suman a éstos (uno por tipo).
 */
export function requisitosDelTexto(texto: string): Requisito[] {
  const t = oneLine(texto);
  const out: Requisito[] = [];
  const frase = (re: RegExp) => {
    const m = t.match(new RegExp(`.{0,100}(?:${re.source}).{0,160}`, "i"));
    return m ? oneLine(m[0]).slice(0, 240) : "";
  };
  const ciudadano = /\b(u\.?s\.? citizen(ship)?|citizen of the united states|ciudadan[oa] (de )?(estados unidos|ee\.? ?uu\.?))\b/i;
  const residente = /\b(lawful,? permanent resident|permanent resident|green card|residente permanente)\b/i;
  if (/\bITAR\b|export control regulations|u\.s\. person/i.test(t)) out.push({ tipo: "itar", pais: "US", texto: frase(/\bITAR\b|export control|u\.s\. person/) });
  else if (ciudadano.test(t)) out.push(residente.test(t) ? { tipo: "residencia", pais: "US", texto: frase(residente) } : { tipo: "ciudadania", pais: "US", texto: frase(ciudadano) });
  if (/security clearance|secret clearance|\bTS\/SCI\b|active clearance/i.test(t)) out.push({ tipo: "clearance", pais: "US", texto: frase(/clearance/) });
  if (/(not|unable to|cannot|won't|will not) (be able to )?(provide |offer |support )?(visa |immigration |work )?sponsor|sponsorship (is )?not (available|offered|provided)|no (visa )?sponsorship/i.test(t)) {
    out.push({ tipo: "sin_sponsorship", pais: "", texto: frase(/sponsor/) });
  }
  return out;
}

const PAISES_ISO = /^[A-Z]{2}$/;

/**
 * La vacante leída por la IA, prolija: sin repetidos, con los requisitos que se leen sin IA y sin unidades que en
 * realidad son la misma empresa. `texto`: el de la página.
 */
export function normalizarVacante(leida: z.infer<typeof VacanteIASchema>, texto: string) {
  // Lo nuevo con valores por defecto, por si el modelo dejó algún campo afuera.
  const v = VacanteSchema.parse(leida);
  const limpia = (list: string[], max: number) => [...new Map(list.map(oneLine).filter(Boolean).map((x) => [x.toLowerCase(), x] as const)).values()].slice(0, max);
  const empresa = oneLine(v.empresa);
  const unidad = oneLine(v.unidad);
  const propias = new Set([empresa, unidad, ...v.unidad_alias].map((x) => companyKey(x)).filter(Boolean));
  const requisitos: Requisito[] = [];
  for (const r of [...requisitosDelTexto(texto), ...v.requisitos]) {
    if (requisitos.some((x) => x.tipo === r.tipo)) continue;
    const pais = oneLine(r.pais).toUpperCase();
    requisitos.push({ tipo: r.tipo, pais: PAISES_ISO.test(pais) ? pais : "", texto: oneLine(r.texto).slice(0, 240) });
  }
  return {
    ...v,
    empresa,
    puesto: oneLine(v.puesto),
    unidad: companyKey(unidad) === companyKey(empresa) ? "" : unidad,
    unidad_alias: limpia(v.unidad_alias, 6),
    otras_unidades: limpia(v.otras_unidades, 8).filter((x) => !propias.has(companyKey(x))),
    empresas_linkedin: limpia(v.empresas_linkedin, 2).filter((x) => companyKey(x) !== companyKey(empresa)),
    ciudad: oneLine(v.ciudad),
    reporta_a: oneLine(v.reporta_a),
    palabras_area: limpia(v.palabras_area, 6),
    requisitos,
  };
}

/** Lo que la extensión reemplaza por el id de la empresa en LinkedIn. Igual que en contactos.ts. */
export const COMPANY_ID_TOKEN = "EMPRESA_ID";

/** Recruiting para puestos de Head, Director, VP o C-level: además del del área, el de liderazgo. */
export const EXECUTIVE_RECRUITING = '"executive recruiting" OR "leadership recruiting" OR "executive search" OR "head of GTM recruitment" OR "executive recruiter"';

function peopleSearch({ keywords, companyId, network }: { keywords?: string; companyId?: string; network?: string[] }): string {
  const q = new URLSearchParams();
  if (companyId) q.set("currentCompany", JSON.stringify([companyId]));
  if (network) q.set("network", JSON.stringify(network));
  if (keywords) q.set("keywords", keywords);
  q.set("origin", "FACETED_SEARCH");
  return `https://www.linkedin.com/search/results/people/?${q.toString().replace(/\+/g, "%20")}`;
}

/** Búsqueda de posts del último mes, de los más nuevos a los más viejos. */
export function linkedinPostsSearchUrl(keywords: string): string {
  const q = new URLSearchParams({ keywords, datePosted: '"past-month"', sortBy: '"date_posted"', origin: "FACETED_SEARCH" });
  return `https://www.linkedin.com/search/results/content/?${q.toString().replace(/\+/g, "%20")}`;
}

export type SearchV2 = {
  tipo: Busqueda;
  keywords: string;
  /** Sin el id de la empresa: por palabras, con la empresa entre comillas (trae ex empleados; sólo si falta el id). */
  url: string;
  /** Filtrada por empresa actual, con COMPANY_ID_TOKEN en lugar del id. */
  urlEmpresa: string;
};

export type PostsSearch = { keywords: string; url: string };

const senior = (nivel: Vacante["nivel"]) => nivel === "head_director" || nivel === "vp_c";

/**
 * Las búsquedas de personas, en el orden en que conviene hacerlas: 1.er grado en la empresa (sin palabras), quien
 * sería el hiring manager (el cargo al que reporta el puesto, 2026-12-08), liderazgo de la unidad y del área, equipo,
 * recruiting del área y, para puestos senior, recruiting de liderazgo. Más dos búsquedas de posts.
 * Equipo (0.8.1) busca en 2.º y 3.er grado: los de 1.er grado ya salen en la primera, y para pedir un referido conviene
 * que haya contactos en común. `hiringManager`: las extensiones anteriores a la 0.8.6 no conocen esa búsqueda.
 */
export function buildSearchesV2(v: Vacante, { hiringManager = true } = {}): { busquedas: SearchV2[]; posts: PostsSearch[] } {
  const empresa = oneLine(v.empresa).replace(/"/g, "");
  if (!empresa) return { busquedas: [], posts: [] };
  const busquedas: SearchV2[] = [
    { tipo: "primer_grado", keywords: "", url: peopleSearch({ keywords: `"${empresa}"`, network: ["F"] }), urlEmpresa: peopleSearch({ companyId: COMPANY_ID_TOKEN, network: ["F"] }) },
  ];
  const add = (tipo: Busqueda, raw: string) => {
    const keywords = oneLine(raw).slice(0, 200);
    if (!keywords) return;
    const network = tipo === "equipo" ? ["S", "O"] : undefined;
    busquedas.push({ tipo, keywords, url: linkedinSearchUrl(`"${empresa}" ${keywords}`), urlEmpresa: peopleSearch({ keywords, companyId: COMPANY_ID_TOKEN, network }) });
  };
  const reporta = oneLine(v.reporta_a || "").replace(/"/g, "");
  if (hiringManager) add("hiring_manager", v.keywords.hiring_manager || (reporta ? `"${reporta}"` : ""));
  add("liderazgo", v.keywords.liderazgo);
  add("equipo", v.keywords.equipo);
  add("recruiting", v.keywords.recruiting || '"talent acquisition" OR recruiter');
  if (senior(v.nivel)) add("recruiting_liderazgo", EXECUTIVE_RECRUITING);
  const puesto = oneLine(v.puesto).replace(/"/g, "").slice(0, 120);
  const posts = puesto
    ? [`${empresa} hiring "${puesto}"`, `"${puesto}" ${empresa}`].map((keywords) => ({ keywords, url: linkedinPostsSearchUrl(keywords) }))
    : [];
  return { busquedas, posts };
}

/* ---------- 2. Preselección (sin IA) ---------- */

export const CardV2Schema = z.object({
  url: z.string().max(300),
  texto: z.string().max(800),
  busqueda: z.enum(BUSQUEDAS),
  /** Salió de la búsqueda filtrada por «Empresa actual». */
  empresaActual: z.boolean().optional(),
  /** Contactos en común (0.8.1): los perfiles del líder o recruiter que esta persona conoce. */
  conoce: z.array(z.string().max(300)).max(4).optional(),
});
export type CardV2 = z.infer<typeof CardV2Schema>;

export const PreseleccionRequestSchema = z.object({
  vacante: VacanteSchema,
  tarjetas: z.array(CardV2Schema).max(MAX_TARJETAS),
});

/** Nombre de empresa comparable: igual que `companyKey` de extension/linkedin.js. */
export function companyKey(name: string): string {
  let key = oneLine(name)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\.(com|io|ai|co|app|net|org|dev|tech|la|ar|mx|br|cl|uy|es)(\.[a-z]{2})?$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  const SUFFIX = / (inc|llc|ltd|limited|corp|corporation|gmbh|plc|pbc|sa|s a|sas|s a s|srl|s r l|sau|s a u|sl|s l)$/;
  while (SUFFIX.test(key)) key = key.replace(SUFFIX, "");
  return key;
}

const norm = (s: string) => ` ${companyKey(s)} `;
const mentions = (text: string, empresa: string) => !!companyKey(empresa) && norm(text).includes(norm(empresa));

export type Grado = "1" | "2" | "3" | "fuera";

const DEGREE_SEGMENT = /^(?:•\s*)?(1|2|3)(?:\.?(?:er|st|nd|rd)\b|\.?[º°])\+?(?:\s|$)|degree connection/i;

/** Titular y ubicación de la tarjeta: los dos segmentos que siguen al grado (o al nombre, si no hay grado). */
export function partesTarjeta(texto: string): { titular: string; ubicacion: string } {
  const segs = segments(texto).filter((s) => !/^(actual|current|anterior|past|previous)\s*:/i.test(s) && !/^(conectar|connect|seguir|follow|mensaje|message|pendiente|pending)$/i.test(s));
  const g = segs.findIndex((s, i) => i > 0 && DEGREE_SEGMENT.test(s.replace(/^•\s*/, "")));
  const start = g > 0 ? g + 1 : 1;
  return { titular: segs[start] || "", ubicacion: segs[start + 1] || "" };
}

/** «## Acerca de» del perfil leído, si está. */
const acercaDe = (perfil: string) => (perfil.match(/## Acerca de\n([\s\S]*?)(\n## |$)/) || [])[1] || "";

/** Idioma y variante para escribirle a una persona (reglas en `elegirIdioma`). */
export function idiomaDeContacto(card: Pick<CardV2, "texto">, perfil: string, v: Pick<Vacante, "idioma_vacante" | "pais_empresa">): IdiomaElegido {
  const { titular, ubicacion } = partesTarjeta(card.texto);
  // En el perfil, la ubicación es el tercer renglón de la tarjeta de arriba (nombre, titular, ubicación).
  const top = perfil.split("\n## ")[0].split("\n");
  return elegirIdioma({
    idiomaVacante: v.idioma_vacante,
    paisEmpresa: v.pais_empresa,
    ubicacion: ubicacion || top[2] || "",
    textoPerfil: `${titular || top[1] || ""} ${acercaDe(perfil)}`,
  });
}

/** Grado de conexión según el texto de la tarjeta («1.er», «2.º», «3.er+», «1st», «2nd»…). */
export function gradoOf(texto: string): Grado {
  const m = texto.match(/(?:^|[·\s])(1|2|3)(?:\.?(?:er|st|nd|rd)\b|\.?[º°])/i);
  return m ? (m[1] as Grado) : "fuera";
}

/** Segmentos de la tarjeta («nombre · grado · titular · ubicación · …»). */
const segments = (texto: string) => texto.split(/\s+·\s+/).map(oneLine).filter(Boolean);

/** RR. HH. que no recluta: no sirve como contacto para una vacante. */
const HR_NO_RECRUIT = /people systems|\bhris\b|people ops|people operations|\bhrbp\b|hr business partner|people (business )?partner|business partner,? (hr|people)|payroll|n[oó]mina|benefits|beneficios|total rewards|compensation|compensaciones|employee experience|people analytics|\bworkplace\b/i;
const RECRUIT = /recruit|reclut|talent acquisition|adquisici[oó]n de talento|talent partner|\btalent\b|sourc|headhunt|executive search|selecci[oó]n/i;
/**
 * Afiliación explícita en el titular: «Partner at Menlo Ventures», «Recruiting @ OpenAI». Sólo «at» y «@»: «en» es
 * ambiguo («Especialista en Growth»).
 */
const AFFILIATION = /(?:\bat\s+|@\s*)([A-Z0-9][^·|,;()]{1,60})/g;
/** Inversores y socios que LinkedIn cuela en el filtro de empresa actual. */
const INVESTOR = /\b(investor|inversor|investing|venture|ventures|capital|vc|board member|advisor|asesor)\b|\bpartner at\b/i;

export type Validacion = { ok: true; segura: boolean } | { ok: false; motivo: string };

/**
 * ¿Trabaja hoy en la empresa? Sí si la línea «Actual:» o el titular la nombran. Con el filtro de empresa actual y sin
 * otra empresa en el titular, se acepta como probable (el perfil lo confirma). Se descartan los ex empleados y los
 * inversores o socios que LinkedIn cuela en el filtro («Partner at Menlo Ventures»).
 */
export function validarEmpresa(card: CardV2, empresa: string): Validacion {
  const segs = segments(card.texto);
  const actual = segs.filter((s) => /^(actual|current|presente)\s*:/i.test(s));
  const anterior = segs.filter((s) => /^(anterior|past|previous)\s*:/i.test(s));
  const resto = segs.filter((s) => !actual.includes(s) && !anterior.includes(s)).join(" · ");
  if (actual.some((s) => mentions(s, empresa))) return { ok: true, segura: true };
  const key = companyKey(empresa);
  // «ex-Anthropic», «Former Anthropic», «previously at Anthropic»; «ex-Google» en un titular de Anthropic no cuenta.
  if (key && !actual.length && new RegExp(` (ex|former|formerly|anteriormente|previously)( at| en)? ${key} `).test(norm(resto))) {
    return { ok: false, motivo: "trabajó antes en la empresa" };
  }
  if (anterior.some((s) => mentions(s, empresa)) && !mentions(resto, empresa)) return { ok: false, motivo: "trabajó antes en la empresa" };
  const otras = otherAffiliation(resto, empresa);
  if (mentions(resto, empresa)) {
    // «Partner at Menlo Ventures · Investor in Anthropic»: nombra la empresa, pero trabaja en otra.
    if (otras.length && INVESTOR.test(resto)) return { ok: false, motivo: `inversor o socio (${otras[0]})` };
    return { ok: true, segura: true };
  }
  if (otras.length) return { ok: false, motivo: INVESTOR.test(resto) ? `inversor o socio (${otras[0]})` : `trabaja en ${otras[0]}` };
  if (card.empresaActual) return { ok: true, segura: false };
  return { ok: false, motivo: "no se ve que trabaje hoy en la empresa" };
}

/**
 * Lo mismo con varios nombres de empleador (la empresa y los de la unidad, 2026-12-08): vale el mejor resultado.
 * Una afiliación a otro de los nombres propios no cuenta como «otra empresa».
 */
export function validarEnEmpresas(card: CardV2, nombres: string[]): Validacion {
  let mejor: Validacion | null = null;
  for (const n of nombres) {
    const r = validarEmpresa(card, n);
    if (r.ok && r.segura) return r;
    if (!r.ok && /^trabaja en |^inversor/.test(r.motivo) && nombres.some((x) => r.motivo.includes(oneLine(x)))) continue;
    if (!mejor || (r.ok && !mejor.ok)) mejor = r;
  }
  return mejor || { ok: false, motivo: "no se ve que trabaje hoy en la empresa" };
}

function otherAffiliation(text: string, empresa: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(AFFILIATION)) {
    const name = oneLine(m[1]).replace(/[.\s]+$/, "");
    if (name && !mentions(name, empresa) && !mentions(empresa, name)) out.push(name);
  }
  return out;
}

/* ---------- Unidad y área (2026-12-08) ---------- */

/** ¿El texto nombra este término? Como palabra entera, sin mayúsculas ni tildes. Términos de una letra no cuentan («X»). */
function nombra(texto: string, termino: string): boolean {
  const k = companyKey(termino);
  return k.length >= 2 && norm(texto).includes(` ${k} `);
}

/** Nombres con que figura la empresa en LinkedIn: la empresa y los otros empleadores de la unidad (xAI, X…). */
export const nombresEmpresa = (v: Vacante) => [v.empresa, ...(v.empresas_linkedin || [])].map(oneLine).filter(Boolean);

export type EstadoUnidad = { estado: "confirmada" | "no_verificada" } | { estado: "otra_unidad"; unidad: string };

/**
 * ¿La persona está en la unidad del puesto? Sólo importa si la vacante nombra una unidad o hay otras en la empresa:
 * - nombra la unidad, un alias o un empleador propio de la unidad (xAI) → confirmada;
 * - nombra otra unidad de la empresa (Starlink en un puesto de SpaceXSI) → otra_unidad, aunque sea del área;
 * - nombra palabras del área del puesto (advertising, ads) → confirmada;
 * - nada de eso → no_verificada.
 * Con una empresa de una sola unidad, todo lo que pasó el filtro de empresa queda confirmado.
 */
export function verificarUnidad(texto: string, v: Vacante): EstadoUnidad {
  const otras = v.otras_unidades || [];
  if (!oneLine(v.unidad || "") && !otras.length) return { estado: "confirmada" };
  const propia = [v.unidad || "", ...(v.unidad_alias || []), ...(v.empresas_linkedin || [])].some((u) => nombra(texto, u));
  if (propia) return { estado: "confirmada" };
  const otra = otras.find((u) => nombra(texto, u));
  if (otra) return { estado: "otra_unidad", unidad: oneLine(otra) };
  if ((v.palabras_area || []).some((p) => nombra(texto, p))) return { estado: "confirmada" };
  return { estado: "no_verificada" };
}

/** Familias de áreas, para no tomar como recruiter de la vacante a quien recluta para otra (finanzas, ingeniería…). */
const FAMILIAS: [string, RegExp][] = [
  ["gtm", /\b(gtm|go-to-market|marketing|growth|sales|ventas|advertising|publicidad|\bads\b|brand|marca|communications|comunicaci[oó]n|business development|partnerships|revenue|customer success|account executive|enablement|media)\b/i],
  ["tech", /\b(engineering|engineer|ingenier[ií]a|software|technical|t[eé]cnico|data|machine learning|\bml\b|\bai\b research|research scientist|hardware|avionics|propulsion|it recruit)\b/i],
  ["finanzas", /\b(finance|financ|accounting|contabilidad|procurement|compras|sourcing de proveedores|treasury|tax|audit)\b/i],
  ["operaciones", /\b(manufacturing|production|producci[oó]n|supply chain|operations|operaciones|logistics|log[ií]stica|technician|t[eé]cnicos|skilled trades|facilities)\b/i],
  ["legal", /\b(legal|counsel|abogad|compliance)\b/i],
];
export const familiasDe = (texto: string) => FAMILIAS.filter(([, re]) => re.test(texto)).map(([id]) => id);

/** La familia del puesto: por el título, el área y las palabras clave (marketing de publicidad → gtm). */
const familiasDelPuesto = (v: Vacante) => familiasDe(`${v.puesto} ${v.area} ${v.equipo} ${(v.palabras_area || []).join(" ")}`);

/**
 * Un recruiter que recluta para otra área (finanzas y compras en un puesto de marketing): su texto nombra áreas y
 * ninguna es la del puesto. Un recruiter sin área («Talent Acquisition») sirve.
 */
export function recrutaOtraArea(texto: string, v: Vacante): boolean {
  const puesto = familiasDelPuesto(v);
  if (!puesto.length) return false;
  const suyas = familiasDe(texto);
  return suyas.length > 0 && !suyas.some((f) => puesto.includes(f));
}

/**
 * Puntos por contactos en común (2026-12-08): crecen con el logaritmo y sin el tope de 10 de antes, que dejaba igual a
 * quien tenía 97 que a quien tenía 10 (caso ARQ). 1 → 4, 5 → 10, 10 → 14, 20 → 18, 30 → 20, 97 → 25. Con tope en 25
 * para que muchos contactos en común no pasen por encima de quien tiene el cargo al que reporta el puesto.
 */
export const puntosComunes = (n: number) => (n > 0 ? Math.min(25, Math.round(4 * Math.log2(1 + n))) : 0);

/** Desde cuántos contactos en común alguien sirve para pedir un referido aunque sea de otra área o sede. */
export const MUCHOS_COMUNES = 15;

/** Contactos en común de una tarjeta o un perfil: «Ana, Leo y 8 contactos más en común» → 10. */
export function contactosEnComun(texto: string): number {
  const m = texto.match(/(\d+)\s+(?:otros?\s+)?(?:contactos?|conexiones|mutual connections?|other mutual connections?)(?:\s+m[aá]s)?(?:\s+en\s+com[uú]n)?/i);
  const nombres = texto.match(/([^·]+?)\s+y\s+\d+\s+contactos?\s+m[aá]s\s+en\s+com[uú]n/i) || texto.match(/([^·]+?)\s+and\s+\d+\s+other mutual/i);
  const extra = nombres ? nombres[1].split(/,|\sy\s|\sand\s/).filter((x) => oneLine(x)).length : 0;
  if (m) return Number(m[1]) + extra;
  if (/(contacto en com[uú]n|mutual connection)/i.test(texto)) return 1;
  return 0;
}

const SENIORITY: [RegExp, number][] = [
  [/\b(chief|cmo|cro|coo|ceo|cto|cpo|c-level|vp|vice president|vicepresident[ea]|svp|evp|founder|co-founder|cofounder|fundador[a]?|cofundador[a]?)\b/i, 40],
  [/\b(head|director|directora|global lead|general manager|gerente general)\b/i, 30],
  [/\binterim\b/i, 5],
  [/\b(lead|leader|manager|gerente|jef[ea]|principal)\b/i, 15],
  [/\bsenior|sr\.?\b/i, 5],
];

/** Palabras de 4 letras o más del área, el equipo y los partners (para puntuar coincidencias). */
function areaWords(v: Vacante): string[] {
  const stop = new Set(["team", "equipo", "the", "and", "para", "with", "area", "área"]);
  return [...new Set(`${v.area} ${v.equipo}`.toLowerCase().split(/[^a-záéíóúñü]+/).filter((w) => w.length >= 4 && !stop.has(w)))];
}

/** ¿El texto nombra la ciudad del puesto o alguna de sus sedes? */
function enSede(texto: string, v: Vacante): boolean {
  const low = texto.toLowerCase();
  const lugares = [v.ciudad || "", ...v.sedes].flatMap((s) => s.split(/[,/]/)).map((p) => p.trim().toLowerCase());
  // «New York City» también figura como «New York» o «NYC» en LinkedIn.
  const variantes = lugares.flatMap((p) => [p, p.replace(/ city$/, ""), ...(/new york/.test(p) ? ["nyc", "new york"] : [])]);
  return variantes.some((p) => p.length >= 3 && low.includes(p));
}

/**
 * Puntaje para ordenar dentro de cada búsqueda: grado, seniority, área, unidad, sede, contactos en común y, en
 * recruiting, el tipo y el área para la que recluta.
 */
export function scoreCard(card: CardV2, v: Vacante): number {
  const t = card.texto;
  let score = 0;
  const grado = gradoOf(t);
  if (grado === "1") score += 100;
  if (grado === "2") score += 8;
  if (card.busqueda === "hiring_manager" || card.busqueda === "liderazgo" || card.busqueda === "equipo") for (const [re, pts] of SENIORITY) if (re.test(t)) score += pts;
  if (card.busqueda === "hiring_manager" && v.reporta_a && nombra(t, v.reporta_a)) score += 30;
  const words = areaWords(v);
  const low = t.toLowerCase();
  score += Math.min(3, words.filter((w) => low.includes(w)).length) * 10;
  if ((v.palabras_area || []).some((p) => nombra(t, p))) score += 10;
  if (enSede(t, v)) score += 10;
  const unidad = verificarUnidad(t, v);
  if (oneLine(v.unidad || "") && unidad.estado === "confirmada") score += 15;
  if (card.busqueda === "recruiting" || card.busqueda === "recruiting_liderazgo") {
    if (familiasDe(t).some((f) => familiasDelPuesto(v).includes(f))) score += 15;
    if (senior(v.nivel) && /executive|leadership|head of .*recruit/i.test(t)) score += 20;
  }
  score += puntosComunes(contactosEnComun(t));
  if (!validarEmpresaSegura(card, v)) score -= 15;
  return score;
}

const validarEmpresaSegura = (card: CardV2, v: Vacante) => {
  const r = validarEnEmpresas(card, nombresEmpresa(v));
  return r.ok && r.segura;
};

export type Preseleccion = {
  /** Tarjetas válidas, ordenadas por búsqueda y puntaje, con su grado. */
  validas: (CardV2 & { grado: Grado; score: number; soloRrhh?: boolean })[];
  /** Perfiles para abrir y leer completos, en orden. */
  abrir: string[];
  descartadas: { url: string; motivo: string }[];
};

/**
 * Sin IA: deja sólo a quienes trabajan hoy en la empresa (o en los empleadores de la unidad), saca a quienes están en
 * otra unidad de la empresa, a recruiters de otra área y a RR. HH. que no recluta (salvo que no haya ningún
 * recruiter: entonces queda una persona, marcada) y elige qué perfiles abrir: los de 1.er grado (hasta 3), 2 de quien
 * sería el hiring manager, 3 de liderazgo, 2 del equipo y 3 de recruiting (en puestos senior, al menos uno de
 * recruiting de liderazgo).
 */
export function preseleccionar(v: Vacante, tarjetas: CardV2[]): Preseleccion {
  const seen = new Set<string>();
  const descartadas: Preseleccion["descartadas"] = [];
  const validas: Preseleccion["validas"] = [];
  const hr: Preseleccion["validas"] = [];
  for (const raw of tarjetas) {
    const url = profileUrl(raw.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const card = { ...raw, url, texto: oneLine(raw.texto) };
    // Un contacto tuyo que conoce al líder puede trabajar en cualquier empresa: sólo tiene que ser de 1.er grado.
    if (BUSQUEDAS_COMUNES.includes(card.busqueda)) {
      if (gradoOf(card.texto) === "1") validas.push({ ...card, grado: "1", score: 100 });
      else descartadas.push({ url, motivo: "no es contacto tuyo" });
      continue;
    }
    const check = validarEnEmpresas(card, nombresEmpresa(v));
    if (!check.ok) {
      descartadas.push({ url, motivo: check.motivo });
      continue;
    }
    // 2026-12-08: gente de otra unidad de la empresa (Starlink en un puesto de publicidad de SpaceXSI).
    const unidad = verificarUnidad(card.texto, v);
    if (unidad.estado === "otra_unidad") {
      descartadas.push({ url, motivo: `trabaja en ${unidad.unidad}, otra unidad de ${oneLine(v.empresa)}` });
      continue;
    }
    if ((card.busqueda === "recruiting" || card.busqueda === "recruiting_liderazgo") && recrutaOtraArea(card.texto, v)) {
      descartadas.push({ url, motivo: "recluta para otra área" });
      continue;
    }
    const item = { ...card, grado: gradoOf(card.texto), score: scoreCard(card, v) };
    if (HR_NO_RECRUIT.test(card.texto) && !RECRUIT.test(card.texto)) {
      hr.push(item);
      continue;
    }
    validas.push(item);
  }
  const hayRecruiters = validas.some((c) => c.busqueda === "recruiting" || c.busqueda === "recruiting_liderazgo");
  hr.sort((a, b) => b.score - a.score);
  hr.forEach((c, i) => {
    if (!hayRecruiters && i === 0) validas.push({ ...c, soloRrhh: true });
    else descartadas.push({ url: c.url, motivo: "RR. HH. que no recluta" });
  });
  validas.sort((a, b) => BUSQUEDAS.indexOf(a.busqueda) - BUSQUEDAS.indexOf(b.busqueda) || b.score - a.score);

  const abrir: string[] = [];
  const take = (list: Preseleccion["validas"], n: number) => {
    for (const c of list) {
      if (n <= 0 || abrir.length >= MAX_PROFILES) break;
      if (abrir.includes(c.url)) continue;
      abrir.push(c.url);
      n--;
    }
  };
  const by = (...tipos: Busqueda[]) => validas.filter((c) => tipos.includes(c.busqueda)).sort((a, b) => b.score - a.score);
  // Los contactos en común no se abren: ya se sabe lo que importa (que conocen al líder).
  const enEmpresa = validas.filter((c) => !BUSQUEDAS_COMUNES.includes(c.busqueda));
  take(enEmpresa.filter((c) => c.grado === "1").sort((a, b) => b.score - a.score), 3);
  take(by("hiring_manager"), 2);
  take(by("liderazgo"), 3);
  take(by("equipo"), 2);
  if (senior(v.nivel)) take(by("recruiting_liderazgo"), 1);
  take(by("recruiting", "recruiting_liderazgo"), senior(v.nivel) ? 2 : 3);
  take([...enEmpresa].sort((a, b) => b.score - a.score), MAX_PROFILES);
  return { validas, abrir, descartadas };
}

/* ---------- 3. Fichas (IA) ---------- */

export const PerfilLeidoSchema = z.object({ url: z.string().max(300), texto: z.string().max(6000) });
export const PostLeidoSchema = z.object({ autor: z.string().max(200), autorUrl: z.string().max(300).optional(), texto: z.string().max(1200), antiguedad: z.string().max(60) });

/**
 * Las fichas se arman en dos pedidos en paralelo (0.8.2): quién decide y recruiting, y referidos internos. Cada uno
 * escribe la mitad: tarda la mitad y, si uno falla, el otro queda. Cada parte elige sólo entre sus tarjetas; las
 * demás van como contexto (para saber a quién conoce cada contacto). Sin `parte`, todo en uno, como antes.
 */
export const PARTES = {
  decide: ["hiring_manager", "liderazgo", "recruiting", "recruiting_liderazgo"],
  referidos: ["primer_grado", "equipo", "contacto_lider", "contacto_recruiting"],
} as const satisfies Record<string, readonly Busqueda[]>;
export type Parte = keyof typeof PARTES;
/**
 * En qué partes se puede elegir una tarjeta (2026-12-08). Además de su búsqueda: un fundador o un Head que salió de la
 * búsqueda del equipo también puede ser de «quién decide»; alguien de liderazgo sin cargo senior («Growth Lead»)
 * también puede ser par; y quien tiene muchos contactos en común con la persona (97 en el caso ARQ) siempre puede
 * ser referido. Antes esas tarjetas sólo eran contexto en la otra parte y nadie las elegía.
 */
export function partesDeTarjeta(card: Pick<CardV2, "busqueda" | "texto">): Parte[] {
  const out = new Set<Parte>((Object.keys(PARTES) as Parte[]).filter((p) => (PARTES[p] as readonly Busqueda[]).includes(card.busqueda)));
  if (BUSQUEDAS_COMUNES.includes(card.busqueda) || card.busqueda === "primer_grado") return [...out];
  const titular = partesTarjeta(card.texto).titular || card.texto;
  const recruiting = card.busqueda === "recruiting" || card.busqueda === "recruiting_liderazgo";
  if (card.busqueda === "equipo" && SENIOR_TITLE.test(titular)) out.add("decide");
  if ((card.busqueda === "hiring_manager" || card.busqueda === "liderazgo") && !SENIOR_TITLE.test(titular)) out.add("referidos");
  if (!recruiting && contactosEnComun(card.texto) >= MUCHOS_COMUNES) out.add("referidos");
  return (Object.keys(PARTES) as Parte[]).filter((p) => out.has(p));
}
const enParte = (parte: Parte | undefined, card: Pick<CardV2, "busqueda" | "texto">) => !parte || partesDeTarjeta(card).includes(parte);

export const FichasRequestSchema = z.object({
  parte: z.enum(["decide", "referidos"]).optional(),
  vacante: VacanteSchema,
  textoVacante: z.string().max(MAX_PAGE_TEXT),
  /** Si el perfil guardado es de un formato viejo, se sigue sin él. */
  profile: ProfileSchema.optional().catch(undefined),
  tarjetas: z.array(CardV2Schema.extend({ soloRrhh: z.boolean().optional() })).min(1).max(MAX_TARJETAS + MAX_COMUNES),
  perfiles: z.array(PerfilLeidoSchema).max(MAX_PROFILES + 2).default([]),
  posts: z.array(PostLeidoSchema).max(20).default([]),
});
export type FichasRequest = z.infer<typeof FichasRequestSchema>;
/** Un pedido de fichas con una vacante guardada antes del 08/12/2026 (sin los campos nuevos). */
export type FichasEntrada = Omit<FichasRequest, "vacante"> & { vacante: Vacante };

export const FichasSchema = z.object({
  contexto: z.object({
    antiguedad: z.string().describe("Cuándo se publicó y qué tan disputada parece; si no hay datos, decirlo"),
    posts: z.string().describe("Posts relevantes del equipo o de los líderes y su postura sobre cómo contactarlos; si no hay, decirlo"),
    caminos: z.string().describe("Caminos para que la presenten: 1.er grado y contactos en común clave, con nombre"),
    orden_notas: z.string().describe("En qué orden usar las 5 notas del mes y a quién mandarle invitación sin nota"),
  }),
  contactos: z
    .array(
      z.object({
        url: z.string().describe("La url de la tarjeta, tal cual"),
        nombre: z.string(),
        cargo: z.string().describe("Cargo actual, copiado"),
        sede: z.string().describe("Ubicación que figura; '' si no figura"),
        grado: z.enum(["1", "2", "3", "fuera"]),
        rol: z.enum(ROLES),
        confianza: z.enum(["alta", "media", "baja"]),
        senales: z.array(z.string()).describe("1 a 4 señales concretas y verificables"),
        trayectoria: z.string().describe("1 o 2 líneas: de dónde viene y qué hace hoy"),
        vinculo: z.string().describe("Lo que tiene en común con quien aplicó, o exactamente 'Sin vínculo directo'"),
        contactos_en_comun: z.array(z.string()).describe("Nombres copiados del texto; [] si no figuran"),
        solo_via_oficial: z.boolean(),
        angulo: z.string().describe("Desde dónde escribirle, en una línea"),
        pitch: z.string().describe("Una línea para la nota, en el idioma de la tarjeta: hasta 80 caracteres"),
        cuerpo: z.string().describe("Cuerpo del mensaje para cuando acepte, en el idioma de la tarjeta: 200 a 400 caracteres"),
        recomendado: z.boolean(),
      }),
    )
    .describe("Hasta 8 personas, de la más a la menos importante: Maru se queda con las 6 mejores"),
});
export type Fichas = z.infer<typeof FichasSchema>;
export type Ficha = Fichas["contactos"][number];

/** Lo justo del CV para encontrar vínculos y escribir: sin email ni teléfono. */
function profileForFichas(profile: FichasRequest["profile"]): string {
  if (!profile) return "(la persona no cargó su CV)";
  return JSON.stringify({
    nombre: profile.nombre,
    titulo: profile.titulo,
    ubicacion: profile.ubicacion,
    resumen: profile.resumen.slice(0, 1500),
    aptitudes: profile.aptitudes.slice(0, 30),
    experiencia: profile.experiencia.slice(0, 6).map((e) => ({ empresa: e.empresa, cargo: e.cargo, inicio: e.inicio, fin: e.fin, ubicacion: e.ubicacion, logros: e.logros.slice(0, 4) })),
    educacion: profile.educacion,
    idiomas: profile.idiomas,
  });
}

/** Nombre de la persona de una tarjeta: el primer segmento («Lucía F. · 1.er · …» → «Lucía F.»). */
export const nombreDeTarjeta = (texto: string) => segments(texto)[0] || "";

/**
 * Tarjetas que sirven: sin contactos en común que no sean de 1.er grado (LinkedIn a veces mezcla sugerencias) y con
 * `conoce` limitado a perfiles que están entre las tarjetas de la empresa.
 */
export function tarjetasUtiles<T extends CardV2>(tarjetas: T[]): T[] {
  const enEmpresa = new Set(tarjetas.filter((t) => !BUSQUEDAS_COMUNES.includes(t.busqueda)).map((t) => profileUrl(t.url)));
  const out: T[] = [];
  let comunes = 0;
  for (const t of tarjetas) {
    if (!BUSQUEDAS_COMUNES.includes(t.busqueda)) {
      out.push(t);
      continue;
    }
    const conoce = (t.conoce || []).map(profileUrl).filter((u) => u && enEmpresa.has(u));
    if (gradoOf(t.texto) !== "1" || !conoce.length || comunes >= MAX_COMUNES) continue;
    comunes++;
    out.push({ ...t, conoce });
  }
  return out;
}

export function fichasBlocks(body: FichasEntrada): Block[] {
  const v = body.vacante;
  const perfilDe = new Map(body.perfiles.map((p) => [profileUrl(p.url), p.texto] as const));
  const tarjetas = tarjetasUtiles(body.tarjetas);
  const nombres = new Map(tarjetas.map((t) => [profileUrl(t.url), nombreDeTarjeta(t.texto)] as const));
  const cards = tarjetas
    .map((c) => {
      const url = profileUrl(c.url) || c.url;
      const { idioma, variante } = idiomaDeContacto(c, perfilDe.get(url) || "", v);
      const conoce = (c.conoce || []).map((u) => nombres.get(u)).filter(Boolean);
      return `<tarjeta url="${attr(url)}" busqueda="${c.busqueda}" grado="${gradoOf(c.texto)}" idioma="${idioma}"${variante ? ` variante="${variante}"` : ""}${c.empresaActual ? ' empresa_actual="si"' : ""}${c.soloRrhh ? ' solo_rrhh="si"' : ""}${conoce.length ? ` conoce="${attr(conoce.join("; "))}"` : ""}${enParte(body.parte, c) ? "" : ' solo_contexto="si"'}>${oneLine(c.texto)}</tarjeta>`;
    })
    .join("\n");
  const perfiles = body.perfiles.map((p) => `<perfil url="${attr(profileUrl(p.url) || p.url)}">\n${p.texto.trim()}\n</perfil>`).join("\n");
  const posts = body.posts.map((p) => `<post autor="${attr(p.autor)}" antiguedad="${attr(p.antiguedad)}">${oneLine(p.texto)}</post>`).join("\n");
  return [
    {
      type: "text",
      text: [
        `<perfil_de_la_persona>\n${profileForFichas(body.profile)}\n</perfil_de_la_persona>`,
        `<vacante empresa="${attr(v.empresa)}" puesto="${attr(v.puesto)}" nivel="${v.nivel}" area="${attr(v.area)}" equipo="${attr(v.equipo)}" unidad="${attr(v.unidad || "")}" otras_unidades="${attr((v.otras_unidades || []).join("; "))}" reporta_a="${attr(v.reporta_a || "")}" palabras_area="${attr((v.palabras_area || []).join("; "))}" ciudad="${attr(v.ciudad || "")}" sedes="${attr(v.sedes.join("; "))}" coordina_con="${attr(v.coordina_con.join("; "))}" partners="${attr(v.partners.join("; "))}" publicada="${attr(v.fecha_publicacion)}" idioma_vacante="${v.idioma_vacante}" pais_empresa="${attr(v.pais_empresa)}">\n${body.textoVacante.slice(0, MAX_PAGE_TEXT)}\n</vacante>`,
        `<tarjetas>\n${cards}\n</tarjetas>`,
        `<perfiles>\n${perfiles || "(no se abrieron perfiles)"}\n</perfiles>`,
        `<posts>\n${posts || "(no se encontraron posts)"}\n</posts>`,
        body.parte === "decide"
          ? "Esta vez armá sólo las fichas de quién decide y de recruiting (hasta 6 personas, sin las tarjetas solo_contexto), el contexto y las notas."
          : body.parte === "referidos"
            ? "Esta vez armá sólo las fichas de referidos internos (hasta 4 personas, sin las tarjetas solo_contexto), el contexto y las notas."
            : "Elegí a quiénes contactar, armá las fichas, el contexto y las notas.",
      ].join("\n\n"),
    },
  ];
}

export const FICHAS_EDITORIAL_PATHS = [
  "contexto.antiguedad",
  "contexto.posts",
  "contexto.caminos",
  "contexto.orden_notas",
  "contactos.*.trayectoria",
  "contactos.*.vinculo",
  "contactos.*.angulo",
  "contactos.*.pitch",
  "contactos.*.cuerpo",
];

const LEADER_ROLES: Rol[] = ["hiring_manager", "lider_area", "jefe_directo"];

/** Nota y mensaje con sus partes fijas, en el idioma elegido; el cierre depende del tipo de contacto (`tipoDeRol`). */
export function escribir(nombre: string, puesto: string, pitch: string, cuerpo: string, { idioma, variante }: IdiomaElegido, rol?: Rol) {
  const tipo = tipoDeRol(rol);
  const nota = armarNota(idioma, nombre, puesto, pitch, tipo);
  const mensaje = armarMensaje(idioma, nombre, cuerpo, { tipo, referir: rol === "puede_referirte", presentar: rol === "puede_presentarte" });
  return { idioma, ...(variante ? { variante } : {}), pitch: nota.pitch, cuerpo: oneLine(cuerpo), nota: nota.nota, mensaje };
}

/* ---------- 4. Reescribir en otro idioma (selector de la ficha) ---------- */

export const ReescribirRequestSchema = z.object({
  vacante: VacanteSchema,
  profile: ProfileSchema.optional().catch(undefined),
  idioma: z.enum(IDIOMAS),
  variante: z.enum(VARIANTES).optional(),
  contacto: z.object({
    nombre: z.string().max(200),
    cargo: z.string().max(300),
    sede: z.string().max(200).default(""),
    rol: z.enum(ROLES),
    trayectoria: z.string().max(800).default(""),
    vinculo: z.string().max(800).default(""),
    contactos_en_comun: z.array(z.string().max(120)).max(10).default([]),
    angulo: z.string().max(400).default(""),
    solo_via_oficial: z.boolean().default(false),
    /** Rol puede_presentarte: a quién te puede presentar (nombres). */
    conoce: z.array(z.string().max(120)).max(4).default([]),
  }),
});
export type ReescribirRequest = z.infer<typeof ReescribirRequestSchema>;

export const ReescribirSchema = z.object({
  pitch: z.string().describe("Una línea para la nota: hasta 80 caracteres"),
  cuerpo: z.string().describe("Cuerpo del mensaje para cuando acepte: 200 a 400 caracteres"),
});

export function reescribirBlocks(body: ReescribirRequest): Block[] {
  const v = body.vacante;
  const c = body.contacto;
  return [
    {
      type: "text",
      text: [
        `<perfil_de_la_persona>\n${profileForFichas(body.profile)}\n</perfil_de_la_persona>`,
        `<vacante empresa="${attr(v.empresa)}" puesto="${attr(v.puesto)}" nivel="${v.nivel}" unidad="${attr(v.unidad || "")}" reporta_a="${attr(v.reporta_a || "")}" palabras_area="${attr((v.palabras_area || []).join("; "))}" partners="${attr(v.partners.join("; "))}" />`,
        `<contacto nombre="${attr(c.nombre)}" cargo="${attr(c.cargo)}" sede="${attr(c.sede)}" rol="${c.rol}" solo_via_oficial="${c.solo_via_oficial ? "si" : "no"}" idioma="${body.idioma}"${body.variante ? ` variante="${body.variante}"` : ""}>\nTrayectoria: ${oneLine(c.trayectoria)}\nVínculo: ${oneLine(c.vinculo)}\nContactos en común: ${c.contactos_en_comun.join(", ") || "ninguno"}\n${c.conoce.length ? `Conoce a: ${c.conoce.join(", ")} (le pedís que te presente)\n` : ""}Ángulo: ${oneLine(c.angulo)}\n</contacto>`,
        "Escribí el pitch y el cuerpo para esta persona, en el idioma y la variante indicados.",
      ].join("\n\n"),
    },
  ];
}
const SIN_VINCULO = "Sin vínculo directo";

/**
 * Grupo de cada ficha (0.8.1), en el orden de prioridad de los referidos internos:
 * - conoce_lider / conoce_recruiting: contactos tuyos que conocen a quien decide o a recruiting (te presentan);
 * - en_empresa: contactos tuyos que trabajan en la empresa (te refieren);
 * - decide: líderes del área y quien sea Head, Director, VP o C-level del equipo;
 * - recruiting: recruiting del área y de liderazgo;
 * - pares: gente del equipo a la par o por debajo del puesto (les pedís un referido).
 */
export const GRUPOS = ["conoce_lider", "conoce_recruiting", "en_empresa", "decide", "recruiting", "pares"] as const;
export type Grupo = (typeof GRUPOS)[number];

/** Cargos de quien decide: nunca son «pares». */
const SENIOR_TITLE = /\b(chief|cmo|cro|coo|ceo|cto|cpo|c-level|vp|vice president|vicepresident[ea]|svp|evp|head|director|directora|general manager|gerente general|founder|co-founder|cofounder|fundador[a]?|cofundador[a]?)\b/i;

export function grupoDe(busqueda: Busqueda, grado: Grado, rol: Rol, cargo: string): Grupo {
  if (busqueda === "contacto_lider") return "conoce_lider";
  if (busqueda === "contacto_recruiting") return "conoce_recruiting";
  if (grado === "1") return "en_empresa";
  if (rol === "recruiting" || rol === "recruiting_liderazgo") return "recruiting";
  if (LEADER_ROLES.includes(rol) || SENIOR_TITLE.test(cargo)) return "decide";
  return "pares";
}

export type Persona = { nombre: string; url: string };

export type FichaFinal = Omit<Ficha, "pitch" | "cuerpo"> & {
  grupo: Grupo;
  /** 2026-12-08: puntaje de relevancia (unidad, área, sede, seniority y cercanía) y por qué, en una línea. */
  puntaje: number;
  porque: string;
  /** false: no se pudo confirmar que esté en la unidad o en la empresa. Nunca es líder ni hiring manager. */
  verificado: boolean;
  /** Contactos tuyos: a quién de la empresa conocen (para pedirles que te presenten). */
  conoce?: Persona[];
  /** Quien decide o recluta: qué contactos tuyos lo conocen. */
  presentadores?: Persona[];
  recomendado: boolean;
  idioma: Idioma;
  variante?: IdiomaElegido["variante"];
  /** Lo que escribió la IA, para rearmar la nota si la persona cambia de idioma o edita. */
  pitch: string;
  cuerpo: string;
  nota: string;
  mensaje: string;
};

/** Lo que el perfil leído dice del trabajo de hoy: la tarjeta de arriba y el primer puesto de «Experiencia». */
export function trabajoActual(perfil: string): { top: string; experiencia: string } {
  const [top, ...secciones] = String(perfil || "").split("\n## ");
  const exp = secciones.find((x) => /^(Experiencia|Experience)\b/i.test(x)) || "";
  return { top: top || "", experiencia: exp.split("\n").slice(1, 7).join("\n") };
}

/**
 * ¿El perfil leído muestra que trabaja hoy en la empresa (o en un empleador de la unidad)? null si no se abrió el
 * perfil o no tiene «Experiencia». Con el primer puesto de la experiencia en otra empresa, false.
 */
export function empresaEnPerfil(perfil: string, nombres: string[]): boolean | null {
  const { top, experiencia } = trabajoActual(perfil);
  if (!oneLine(experiencia)) return null;
  if (nombres.some((n) => nombra(experiencia, n))) return true;
  // Sin la empresa en el primer puesto: sólo si el titular la nombra sin «ex».
  const titular = top.split("\n")[1] || "";
  return nombres.some((n) => nombra(titular, n)) && !/\b(ex|former|formerly|anteriormente|previously)\b/i.test(titular);
}

/** Puntos por rol: quien decide arriba, recruiting y los contactos tuyos después, el equipo al final. */
const PUNTOS_ROL: Record<Rol, number> = {
  hiring_manager: 45,
  puede_presentarte: 38,
  lider_area: 34,
  puede_referirte: 34,
  jefe_directo: 32,
  recruiting_liderazgo: 26,
  recruiting: 24,
  par: 14,
  equipo: 6,
};

/** Hasta cuántas fichas por pestaña entran en las 6, en una primera vuelta. */
export const TOPE_GRUPO: Record<"decide" | "recruiting" | "referidos", number> = { decide: 3, recruiting: 2, referidos: 3 };
const pestanaDe = (g: Grupo) => (g === "decide" ? "decide" : g === "recruiting" ? "recruiting" : "referidos");

const nombreUnidad = (v: Vacante) => oneLine(v.unidad || "") || oneLine(v.empresa);

/**
 * Puntaje de relevancia y el porqué, en una línea, con hechos que se vieron (2026-12-08): rol, unidad, área, sede,
 * seniority y cercanía (2.º grado y contactos en común). Lo que no se pudo verificar resta mucho.
 */
export function puntaje(
  c: Pick<FichaFinal, "rol" | "cargo" | "grado" | "confianza" | "verificado" | "conoce" | "recomendado">,
  texto: string,
  v: Vacante,
): { puntaje: number; porque: string } {
  const motivos: string[] = [];
  let p = PUNTOS_ROL[c.rol] ?? 0;
  const reporta = oneLine(v.reporta_a || "");
  if (c.rol === "hiring_manager") motivos.push(reporta && nombra(`${c.cargo} ${texto}`, reporta) ? `Es ${reporta}, a quien reporta el puesto` : "Probable hiring manager del puesto");
  else if (c.rol === "lider_area") motivos.push("Lidera el área del puesto");
  else if (c.rol === "jefe_directo") motivos.push("Probable jefe directo");
  else if (c.rol === "recruiting_liderazgo") motivos.push("Recluta puestos de liderazgo del área");
  else if (c.rol === "recruiting") motivos.push("Recluta para el área del puesto");
  else if (c.rol === "puede_presentarte") motivos.push(c.conoce?.length ? `Contacto tuyo que conoce a ${c.conoce.map((x) => x.nombre).join(" y ")}` : "Contacto tuyo que conoce a alguien del equipo");
  else if (c.rol === "puede_referirte") motivos.push("Contacto tuyo que trabaja ahí");
  else if (c.rol === "par") motivos.push("Del mismo equipo, para pedir un referido");
  else motivos.push("Del equipo");
  if (c.verificado) {
    if (oneLine(v.unidad || "")) {
      p += 15;
      motivos.push(`en ${nombreUnidad(v)}`);
    }
  } else {
    p -= 40;
    motivos.push(`no pudimos confirmar que esté en ${nombreUnidad(v)}`);
  }
  if ((v.palabras_area || []).some((w) => nombra(texto, w)) || areaWords(v).some((w) => texto.toLowerCase().includes(w))) p += 10;
  if (enSede(texto, v)) {
    // Para un referido, estar en la sede del puesto pesa más (2026-12-08, caso ARQ: el par de Buenos Aires quedaba
    // detrás de los de Londres).
    p += c.rol === "par" || c.rol === "equipo" || c.rol === "puede_referirte" ? 15 : 8;
    motivos.push(oneLine(v.ciudad || "") || "en la sede del puesto");
  }
  for (const [re, pts] of SENIORITY) if (re.test(c.cargo)) p += Math.round(pts / 4);
  const comunes = contactosEnComun(texto);
  if (c.grado === "1") p += 20;
  if (c.grado === "2") p += 8;
  p += puntosComunes(comunes);
  const cercania = [c.grado === "2" ? "2.º grado" : "", comunes ? `${comunes} ${comunes === 1 ? "contacto" : "contactos"} en común` : ""].filter(Boolean).join(", ");
  if (cercania && c.grado !== "1") motivos.push(cercania);
  if (c.confianza === "alta") p += 5;
  if (c.confianza === "baja") p -= 10;
  if (c.recomendado) p += 4;
  const porque = motivos.join(" · ");
  return { puntaje: p, porque: porque.charAt(0).toUpperCase() + porque.slice(1) };
}

/**
 * Las 6 mejores (2026-12-08), por puntaje: primero hasta 3 de quién decide, 2 de recruiting y 3 de referidos;
 * después se completa con las que siguen. Las no verificadas entran sólo si quedan menos de 4.
 */
export function elegirContactos<T extends Pick<FichaFinal, "puntaje" | "grupo" | "verificado">>(lista: T[], max = MAX_CONTACTOS): T[] {
  const orden = [...lista].sort((a, b) => b.puntaje - a.puntaje);
  const out: T[] = [];
  const usados: Record<string, number> = {};
  for (const c of orden) {
    if (out.length >= max || !c.verificado) continue;
    const pest = pestanaDe(c.grupo);
    if ((usados[pest] || 0) >= TOPE_GRUPO[pest]) continue;
    usados[pest] = (usados[pest] || 0) + 1;
    out.push(c);
  }
  for (const c of orden) if (out.length < max && c.verificado && !out.includes(c)) out.push(c);
  for (const c of orden) if (out.length < 4 && !out.includes(c)) out.push(c);
  return out.sort((a, b) => b.puntaje - a.puntaje);
}

/**
 * Valida las fichas contra lo que se vio en LinkedIn:
 * - sólo personas de las tarjetas, una vez cada una; el grado sale de la tarjeta, no de la IA;
 * - 1.er grado: rol «Puede referirte»; nadie más lleva ese rol;
 * - 2026-12-08: si el perfil leído muestra que hoy trabaja en otra empresa, o la persona está en otra unidad de la
 *   empresa, queda afuera; si no se puede confirmar la unidad, queda «no verificada» y nunca es líder ni hiring manager;
 * - «Líder del área», «Probable jefe directo» o «Hiring manager» sin señales pasa a «Equipo» con confianza baja;
 * - RR. HH. que no recluta queda afuera salvo la tarjeta marcada `soloRrhh`; recruiters de otra área, afuera;
 * - contactos en común: sólo nombres que figuran en el texto visto;
 * - puntaje y porqué en código, y las 6 mejores (`elegirContactos`), las 3 primeras recomendadas;
 * - nota y mensaje armados en código (`armarNota`, `armarMensaje`) en el idioma de cada persona, con el cierre de su
 *   tipo de contacto: el aviso de que aplicó y el cierre son fijos y la nota nunca pasa de 200.
 */
export function finalizeFichas(
  fichas: Fichas,
  body: Pick<FichasEntrada, "tarjetas" | "perfiles" | "vacante"> & { parte?: Parte },
  /** La extensión muestra referidos internos (0.8.1+). Las anteriores no conocen el rol «par»: les llega «equipo». */
  { referidos = true, hiringManager = true } = {},
): { contexto: Fichas["contexto"]; contactos: FichaFinal[] } {
  const v = body.vacante;
  const tarjetas = tarjetasUtiles(body.tarjetas);
  const cards = new Map(tarjetas.map((t) => [profileUrl(t.url), t] as const).filter(([u]) => !!u));
  const perfiles = new Map(body.perfiles.map((p) => [profileUrl(p.url), p.texto] as const));
  const nombres = nombresEmpresa(v);
  const seen = new Set<string>();
  const out: FichaFinal[] = [];
  for (const f of fichas.contactos) {
    const url = profileUrl(f.url);
    const card = cards.get(url);
    if (!url || !card || seen.has(url) || !enParte(body.parte, card)) continue;
    if (HR_NO_RECRUIT.test(`${card.texto} ${f.cargo}`) && !RECRUIT.test(`${card.texto} ${f.cargo}`) && !card.soloRrhh) continue;
    seen.add(url);
    const comun = BUSQUEDAS_COMUNES.includes(card.busqueda);
    const perfil = perfiles.get(url) || "";
    const actual = trabajoActual(perfil);
    // Verificación (2026-12-08): empresa en el perfil, unidad y área de los recruiters. No aplica a tus contactos que
    // conocen a alguien de la empresa: pueden trabajar en cualquier lado.
    let verificado = true;
    if (!comun) {
      if (empresaEnPerfil(perfil, nombres) === false) continue;
      const textoUnidad = `${card.texto} ${f.cargo} ${actual.top} ${actual.experiencia}`;
      const unidad = verificarUnidad(textoUnidad, v);
      if (unidad.estado === "otra_unidad") continue;
      // Con una sola unidad, alcanza con el filtro de empresa actual (y que el perfil, si se abrió, no lo desmienta).
      verificado = unidad.estado === "confirmada";
      if ((f.rol === "recruiting" || f.rol === "recruiting_liderazgo" || card.busqueda === "recruiting" || card.busqueda === "recruiting_liderazgo") && recrutaOtraArea(`${card.texto} ${f.cargo} ${actual.top}`, v)) continue;
    }
    const grado = gradoOf(card.texto);
    const visto = `${card.texto} ${perfil}`.toLowerCase();
    const senales = f.senales.map(oneLine).filter(Boolean).slice(0, 4);
    let rol = f.rol;
    let confianza = f.confianza;
    if (comun) rol = "puede_presentarte";
    else if (grado === "1") rol = "puede_referirte";
    else if (rol === "puede_referirte" || rol === "puede_presentarte") rol = card.busqueda === "recruiting_liderazgo" ? "recruiting_liderazgo" : card.busqueda === "recruiting" ? "recruiting" : "equipo";
    if (LEADER_ROLES.includes(rol) && (!senales.length || !verificado)) {
      rol = "equipo";
      confianza = "baja";
    }
    if (rol === "hiring_manager" && !hiringManager) rol = "jefe_directo";
    const grupo = grupoDe(card.busqueda, grado, rol, `${f.cargo} ${partesTarjeta(card.texto).titular}`);
    if (grupo === "pares" && referidos) rol = "par";
    else if (rol === "par") rol = "equipo";
    const conoce = comun ? (card.conoce || []).map((u) => ({ url: u, nombre: nombreDeTarjeta(cards.get(u)?.texto || "") })).filter((p) => p.nombre) : undefined;
    const cargo = oneLine(f.cargo);
    const { puntaje: pts, porque } = puntaje({ rol, cargo, grado, confianza, verificado, conoce, recomendado: f.recomendado }, `${card.texto} ${actual.top} ${actual.experiencia}`, v);
    out.push({
      ...f,
      url,
      grado,
      rol,
      confianza,
      senales,
      nombre: oneLine(f.nombre),
      cargo,
      sede: oneLine(f.sede),
      trayectoria: oneLine(f.trayectoria),
      vinculo: oneLine(f.vinculo) || SIN_VINCULO,
      contactos_en_comun: f.contactos_en_comun.map(oneLine).filter((n) => n.length >= 3 && visto.includes(n.toLowerCase())),
      angulo: oneLine(f.angulo),
      grupo,
      puntaje: pts,
      porque,
      verificado,
      ...(conoce ? { conoce } : {}),
      ...escribir(f.nombre, v.puesto, f.pitch, f.cuerpo, idiomaDeContacto(card, perfil, v), rol),
    });
  }
  const contactos = elegirContactos(out).map((c, i) => ({ ...c, recomendado: i < MAX_RECOMENDADOS }));
  // A quien decide o recluta: qué contactos tuyos (que quedaron en la lista) lo conocen.
  for (const c of contactos) {
    const presentadores = contactos.filter((x) => x.conoce?.some((p) => p.url === c.url)).map((x) => ({ nombre: x.nombre, url: x.url }));
    if (presentadores.length) c.presentadores = presentadores;
  }
  return { contexto: fichas.contexto, contactos };
}
