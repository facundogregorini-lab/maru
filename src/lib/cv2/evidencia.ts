import type { Profile } from "../schemas";

/**
 * Capa de evidencia del CV V2 (docs/CV-V2.md, etapa 1). Todo por código, sin IA.
 * Cada afirmación del perfil recibe un id; cada cifra queda con su empresa, período y unidad.
 * El generador cita ids y el control de hechos comprueba que una cifra salga de la evidencia citada.
 */

export type Fuente = "linkedin" | "cv" | "texto" | "respuesta" | "cv_de_maru";
/** reportado: lo dice la fuente; confirmado: lo dijo la persona en una respuesta; inferido: lo dedujo Maru. */
export type EstadoEvidencia = "reportado" | "confirmado" | "corroborado" | "inferido" | "en_conflicto" | "faltante";
export type TipoEvidencia = "cargo" | "descripcion" | "logro" | "aptitud" | "educacion" | "certificacion" | "idioma" | "resumen" | "respuesta";

export type UnidadMetrica = "porcentaje" | "multiplicador" | "moneda" | "personas" | "mercados" | "cantidad";

export type Metrica = {
  /** El texto tal como aparece ("US$2M", "35%", "equipo de 12"). */
  texto: string;
  valor: number;
  unidad: UnidadMetrica;
  /** Sólo moneda: "USD", "EUR", "ARS"… o "" si no se sabe. */
  moneda: string;
};

export type Evidencia = {
  id: string;
  tipo: TipoEvidencia;
  /** Índice de la experiencia (0-based) o null si no pertenece a una. */
  experiencia: number | null;
  empresa: string;
  periodo: string;
  texto: string;
  metricas: Metrica[];
  fuente: Fuente;
  estado: EstadoEvidencia;
};

export type Alcance = {
  /** El equipo más grande que menciona la experiencia, o null. */
  equipo: number | null;
  /** Gestiona a otros líderes (managers, gerentes, jefes). */
  gestorDeGestores: boolean;
  presupuesto: Metrica | null;
  mercados: number | null;
};

export type ExperienciaEvidencia = {
  indice: number;
  empresa: string;
  cargo: string;
  inicio: string;
  fin: string;
  /** Meses del intervalo (conservador si sólo hay año); null si faltan fechas. */
  meses: number | null;
  liderazgo: boolean;
  alcance: Alcance;
  ids: string[];
};

export type Conflicto = { tipo: "fechas_invertidas" | "fecha_futura" | "fecha_faltante" | "dato_incompleto" | "cargo_repetido_superpuesto"; experiencia: number; detalle: string };

export type CareerProfile = {
  fuente: Fuente;
  evidencias: Evidencia[];
  experiencias: ExperienciaEvidencia[];
  /** Años calculados por unión de intervalos: los empleos superpuestos no suman dos veces. */
  anios: { experiencia: number; liderazgo: number; gestionDeGestores: number };
  conflictos: Conflicto[];
};

/* ---------- Fechas ---------- */

/** Mes absoluto (año × 12 + mes - 1). Sólo año: diciembre al empezar y enero al terminar, para no inflar. */
export function mesDe(fecha: string, extremo: "inicio" | "fin", hoy: Date): number | null {
  const f = fecha.trim().toLowerCase();
  if (!f) return null;
  if (/^(actual|present|presente|current|atual|hoy|today|en curso)/.test(f)) return extremo === "fin" ? hoy.getUTCFullYear() * 12 + hoy.getUTCMonth() : null;
  const mmaaaa = f.match(/^(\d{1,2})\/(\d{4})$/);
  if (mmaaaa) {
    const m = Number(mmaaaa[1]);
    if (m < 1 || m > 12) return null;
    return Number(mmaaaa[2]) * 12 + m - 1;
  }
  const aaaa = f.match(/^(\d{4})$/);
  if (aaaa) return Number(aaaa[1]) * 12 + (extremo === "inicio" ? 11 : 0);
  return null;
}

type Intervalo = [number, number];

/** Meses cubiertos por la unión de intervalos (cada uno con inicio y fin inclusivos). */
export function mesesUnion(intervalos: Intervalo[]): number {
  const xs = intervalos.filter(([a, b]) => b >= a).sort((x, y) => x[0] - y[0]);
  let total = 0;
  let cur: Intervalo | null = null;
  for (const [a, b] of xs) {
    if (!cur || a > cur[1] + 1) {
      if (cur) total += cur[1] - cur[0] + 1;
      cur = [a, b];
    } else cur[1] = Math.max(cur[1], b);
  }
  if (cur) total += cur[1] - cur[0] + 1;
  return total;
}

const anios = (meses: number) => Math.floor((meses / 12) * 10) / 10;

/** Años de un grupo de experiencias (por índice), también por unión: sirve para «N años en X» citando sólo esas. */
export function aniosDeExperiencias(career: CareerProfile, indices: number[], hoy = new Date()): number {
  const xs: Intervalo[] = [];
  for (const i of new Set(indices)) {
    const e = career.experiencias[i];
    const a = e ? mesDe(e.inicio, "inicio", hoy) : null;
    const b = e ? mesDe(e.fin, "fin", hoy) : null;
    if (a !== null && b !== null) xs.push([a, b]);
  }
  return anios(mesesUnion(xs));
}

/* ---------- Métricas ---------- */

const ESCALA: Record<string, number> = { k: 1e3, mil: 1e3, m: 1e6, mm: 1e6, millones: 1e6, million: 1e6, millions: 1e6, b: 1e9, bn: 1e9, billion: 1e9, billions: 1e9 };
const MONEDA: [RegExp, string][] = [
  [/^(us\$|usd|u\$s|u\$d)$/i, "USD"],
  [/^(€|eur|euros?)$/i, "EUR"],
  [/^(£|gbp)$/i, "GBP"],
  [/^(ars|\$ar)$/i, "ARS"],
  [/^(r\$|brl)$/i, "BRL"],
  [/^(mxn)$/i, "MXN"],
  [/^\$$/, ""],
];

/** "1.500.000", "1,500,000", "1.5", "1,5" → número. */
export function numero(raw: string): number {
  const s = raw.replace(/\s/g, "");
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  return Number(s.replace(",", "."));
}

const NUM = String.raw`\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?`;
const ESC = String.raw`(?:\s?(?:k|mm|m|b|bn|mil|millones|millions?|billions?))?`;
const RE_MONEDA = new RegExp(String.raw`(us\$|u\$s|u\$d|usd|eur|€|£|gbp|ars|r\$|brl|mxn|\$)\s?(${NUM})(${ESC})\b|(${NUM})(${ESC})\s?(usd|eur|euros?|ars|brl|mxn|gbp)\b`, "gi");
const RE_PORCENTAJE = new RegExp(String.raw`([+-]?)(${NUM})\s?(%|por ?ciento|percent|pp\b|p\.p\.)`, "gi");
const RE_MULT = new RegExp(String.raw`\b(${NUM})\s?(x|×)(?![a-z])`, "gi");
const RE_PERSONAS = new RegExp(String.raw`\b(?:team|equipo|equipe)s?\s(?:of|de|con)\s(?:up to |hasta |más de |over |\+)?(${NUM})\b|\b(${NUM})\+?\s(?:direct reports?|reportes directos|people|personas|employees|empleados|colaboradores|pessoas|reports|ftes?|engineers|ingenieros|analistas|analysts|managers|gerentes|vendedores|reps)\b`, "gi");
const RE_MERCADOS = new RegExp(String.raw`\b(${NUM})\+?\s(?:countries|países|paises|markets|mercados|regions|regiones|países de|cities|ciudades)\b`, "gi");
const RE_CANTIDAD = new RegExp(String.raw`(?<![\w.,$€£])(${NUM})(${ESC})\+?\s(?:users|usuarios|clients|clientes|customers|accounts|cuentas|stores|tiendas|locales|downloads|descargas|leads|sellers|vendedores|merchants|comercios|students|alumnos|projects|proyectos|campaigns|campañas|launches|lanzamientos|products|productos|partners|socios|sucursales|branches|units|unidades|orders|pedidos|transactions|transacciones|installs|suscriptores|subscribers|followers|seguidores)\b`, "gi");

function escala(raw: string | undefined): number {
  const k = (raw ?? "").trim().toLowerCase();
  return k ? ESCALA[k] ?? 1 : 1;
}

function monedaDe(raw: string): string {
  for (const [re, code] of MONEDA) if (re.test(raw.trim())) return code;
  return "";
}

/** Cifras de un texto con su unidad. No busca años sueltos (2021) ni números sin unidad. */
export function extraerMetricas(texto: string): Metrica[] {
  const out: Metrica[] = [];
  const ocupado: [number, number][] = [];
  const libre = (i: number, j: number) => !ocupado.some(([a, b]) => i < b && j > a);
  const add = (m: RegExpExecArray, metrica: Omit<Metrica, "texto">) => {
    const i = m.index;
    const j = i + m[0].length;
    if (!libre(i, j) || !Number.isFinite(metrica.valor)) return;
    ocupado.push([i, j]);
    out.push({ texto: m[0].trim(), ...metrica });
  };
  for (const m of texto.matchAll(RE_MONEDA)) {
    if (m[2]) add(m, { valor: numero(m[2]) * escala(m[3]), unidad: "moneda", moneda: monedaDe(m[1]) });
    else add(m, { valor: numero(m[4]) * escala(m[5]), unidad: "moneda", moneda: monedaDe(m[6]) });
  }
  for (const m of texto.matchAll(RE_PORCENTAJE)) add(m, { valor: numero(m[2]) * (m[1] === "-" ? -1 : 1), unidad: "porcentaje", moneda: "" });
  for (const m of texto.matchAll(RE_MULT)) add(m, { valor: numero(m[1]), unidad: "multiplicador", moneda: "" });
  for (const m of texto.matchAll(RE_PERSONAS)) add(m, { valor: numero(m[1] ?? m[2]), unidad: "personas", moneda: "" });
  for (const m of texto.matchAll(RE_MERCADOS)) add(m, { valor: numero(m[1]), unidad: "mercados", moneda: "" });
  for (const m of texto.matchAll(RE_CANTIDAD)) add(m, { valor: numero(m[1]) * escala(m[2]), unidad: "cantidad", moneda: "" });
  return out;
}

/** Dos cifras dicen lo mismo: misma unidad, mismo valor (±1%) y, si ambas tienen moneda, la misma. */
export function mismaMetrica(a: Metrica, b: Metrica): boolean {
  if (a.unidad !== b.unidad) return false;
  if (a.unidad === "moneda" && a.moneda && b.moneda && a.moneda !== b.moneda) return false;
  const va = Math.abs(a.valor);
  const vb = Math.abs(b.valor);
  return Math.abs(va - vb) <= Math.max(va, vb) * 0.01;
}

/* ---------- Cargo y alcance ---------- */

const LIDERAZGO = /\b(manager|head|director|directora|vp|vice ?president|chief|c[ets]o|cmo|cfo|coo|cpo|cro|ceo|lead|leader|líder|lider|jefe|jefa|gerente|supervisor|supervisora|coordinador|coordinadora|responsable de|founder|co-?founder|fundador|fundadora|cofundador|cofundadora|owner|partner|socio|socia|diretor|diretora|gerente)\b/i;
const NO_LIDERAZGO = /\b(intern|pasante|trainee|estagi[aá]ri[oa]|assistant to|asistente de)\b/i;
const GESTOR_DE_GESTORES = /\b(managers?|gerentes|jefes|jefas|leads|líderes|lideres|directors|directores|heads)\b[^.]{0,40}\b(reporting|que (me )?reportaban|reportando|a cargo|bajo mi|under me|direct reports?|reportes)|\b(managed|led|lideré|gestioné|dirigí|liderando|leading|managing)\b[^.]{0,40}\b(managers|gerentes|jefes|leads|líderes|lideres|directors|directores|heads)\b|\bmanager of managers\b/i;
const PAUSA = /\b(career break|pausa (de carrera|profesional)|sab[aá]tico|sabbatical|licencia)\b/i;

export function esLiderazgo(cargo: string): boolean {
  return LIDERAZGO.test(cargo) && !NO_LIDERAZGO.test(cargo);
}

function alcanceDe(textos: string[]): Alcance {
  const metricas = textos.flatMap(extraerMetricas);
  const equipo = metricas.filter((m) => m.unidad === "personas").map((m) => m.valor);
  const mercados = metricas.filter((m) => m.unidad === "mercados").map((m) => m.valor);
  const presupuesto =
    textos
      .filter((t) => /\b(budget|presupuesto|or[cç]amento|p&l|spend|inversi[oó]n|investment)\b/i.test(t))
      .flatMap(extraerMetricas)
      .filter((m) => m.unidad === "moneda")
      .sort((a, b) => b.valor - a.valor)[0] ?? null;
  return {
    equipo: equipo.length ? Math.max(...equipo) : null,
    gestorDeGestores: textos.some((t) => GESTOR_DE_GESTORES.test(t)),
    presupuesto,
    mercados: mercados.length ? Math.max(...mercados) : null,
  };
}

/* ---------- Perfil → evidencia ---------- */

/** Marca que `applyGapAnswers` agrega a los datos que completó la persona. */
const RESPUESTA = /\(dato aportado por la persona[^)]*\)\s*$/;

/** Una respuesta de la persona a una pregunta de la postulación: cuenta como evidencia confirmada. */
export type RespuestaPersona = { pregunta: string; respuesta: string };

export function construirEvidencia(profile: Profile, opts: { fuente?: Fuente; hoy?: Date; respuestas?: RespuestaPersona[] } = {}): CareerProfile {
  const fuente = opts.fuente ?? "cv";
  const hoy = opts.hoy ?? new Date();
  const base = fuente === "cv_de_maru" ? "inferido" : "reportado";
  const evidencias: Evidencia[] = [];
  const conflictos: Conflicto[] = [];

  const experiencias: ExperienciaEvidencia[] = profile.experiencia.map((e, i) => {
    const periodo = [e.inicio, e.fin].filter(Boolean).join(" – ");
    const ids: string[] = [];
    const push = (ev: Omit<Evidencia, "experiencia" | "empresa" | "periodo">) => {
      evidencias.push({ ...ev, experiencia: i, empresa: e.empresa, periodo });
      ids.push(ev.id);
    };
    push({ id: `E${i + 1}.c`, tipo: "cargo", texto: e.cargo, metricas: [], fuente, estado: base });
    if (e.descripcion.trim()) push({ id: `E${i + 1}.d`, tipo: "descripcion", texto: e.descripcion.trim(), metricas: extraerMetricas(e.descripcion), fuente, estado: base });
    e.logros.forEach((l, j) => {
      const respuesta = RESPUESTA.test(l);
      const texto = l.replace(RESPUESTA, "").trim();
      push({ id: `E${i + 1}.${j + 1}`, tipo: "logro", texto, metricas: extraerMetricas(texto), fuente: respuesta ? "respuesta" : fuente, estado: respuesta ? "confirmado" : base });
    });
    e.fragmentos_incompletos.forEach((f) => conflictos.push({ tipo: "dato_incompleto", experiencia: i, detalle: f }));

    const ini = mesDe(e.inicio, "inicio", hoy);
    const fin = mesDe(e.fin, "fin", hoy);
    const ahora = hoy.getUTCFullYear() * 12 + hoy.getUTCMonth();
    let meses: number | null = null;
    if (ini === null || fin === null) conflictos.push({ tipo: "fecha_faltante", experiencia: i, detalle: `${e.cargo} en ${e.empresa}: ${periodo || "sin fechas"}` });
    else if (ini > ahora || fin > ahora) conflictos.push({ tipo: "fecha_futura", experiencia: i, detalle: `${e.cargo} en ${e.empresa}: ${periodo}` });
    else if (fin < ini) conflictos.push({ tipo: "fechas_invertidas", experiencia: i, detalle: `${e.cargo} en ${e.empresa}: ${periodo}` });
    else meses = fin - ini + 1;

    const textos = [e.descripcion, ...e.logros];
    return { indice: i, empresa: e.empresa, cargo: e.cargo, inicio: e.inicio, fin: e.fin, meses, liderazgo: esLiderazgo(e.cargo), alcance: alcanceDe(textos), ids };
  });

  // El mismo cargo en la misma empresa con fechas que se pisan suele ser un duplicado de la lectura.
  experiencias.forEach((a, i) =>
    experiencias.slice(i + 1).forEach((b) => {
      if (a.empresa.trim().toLowerCase() !== b.empresa.trim().toLowerCase() || a.cargo.trim().toLowerCase() !== b.cargo.trim().toLowerCase()) return;
      const [ai, af, bi, bf] = [mesDe(a.inicio, "inicio", hoy), mesDe(a.fin, "fin", hoy), mesDe(b.inicio, "inicio", hoy), mesDe(b.fin, "fin", hoy)];
      if ([ai, af, bi, bf].some((x) => x === null)) return;
      if (ai! <= bf! && bi! <= af!) conflictos.push({ tipo: "cargo_repetido_superpuesto", experiencia: b.indice, detalle: `${b.cargo} en ${b.empresa} figura dos veces con fechas superpuestas` });
    }),
  );

  const n = (prefijo: string) => {
    let k = 0;
    return () => `${prefijo}${++k}`;
  };
  if (profile.resumen.trim()) evidencias.push({ id: "R1", tipo: "resumen", experiencia: null, empresa: "", periodo: "", texto: profile.resumen.trim(), metricas: extraerMetricas(profile.resumen), fuente, estado: base });
  const apt = n("A");
  for (const a of profile.aptitudes) if (a.trim()) evidencias.push({ id: apt(), tipo: "aptitud", experiencia: null, empresa: "", periodo: "", texto: a.trim(), metricas: [], fuente, estado: base });
  const edu = n("F");
  for (const ed of profile.educacion) evidencias.push({ id: edu(), tipo: "educacion", experiencia: null, empresa: ed.institucion, periodo: [ed.inicio, ed.fin].filter(Boolean).join(" – "), texto: [ed.titulo, ed.institucion].filter(Boolean).join(", "), metricas: [], fuente, estado: base });
  const cert = n("C");
  for (const c of profile.certificaciones) evidencias.push({ id: cert(), tipo: "certificacion", experiencia: null, empresa: c.emisor, periodo: c.anio, texto: [c.nombre, c.emisor].filter(Boolean).join(", "), metricas: [], fuente, estado: base });
  const idi = n("I");
  for (const l of profile.idiomas) evidencias.push({ id: idi(), tipo: "idioma", experiencia: null, empresa: "", periodo: "", texto: l.nivel ? `${l.idioma} (${l.nivel})` : l.idioma, metricas: [], fuente, estado: base });

  const resp = n("P");
  for (const r of opts.respuestas ?? []) {
    const texto = r.respuesta.trim();
    // Las respuestas rápidas tipo «No», «Necesito sponsor» también cuentan: dicen algo de la persona.
    if (texto) evidencias.push({ id: resp(), tipo: "respuesta", experiencia: null, empresa: "", periodo: "", texto: `${r.pregunta.trim()} → ${texto}`.slice(0, 1600), metricas: extraerMetricas(texto), fuente: "respuesta", estado: "confirmado" });
  }

  const intervalo = (x: ExperienciaEvidencia): Intervalo | null => {
    if (x.meses === null) return null;
    const i = mesDe(x.inicio, "inicio", hoy)!;
    return [i, i + x.meses - 1];
  };
  const trabajo = experiencias.filter((x) => !PAUSA.test(x.cargo) && !PAUSA.test(x.empresa));
  const tramos = (xs: ExperienciaEvidencia[]) => xs.map(intervalo).filter((x): x is Intervalo => !!x);
  return {
    fuente,
    evidencias,
    experiencias,
    anios: {
      experiencia: anios(mesesUnion(tramos(trabajo))),
      liderazgo: anios(mesesUnion(tramos(trabajo.filter((x) => x.liderazgo || (x.alcance.equipo ?? 0) >= 2)))),
      gestionDeGestores: anios(mesesUnion(tramos(trabajo.filter((x) => x.alcance.gestorDeGestores)))),
    },
    conflictos,
  };
}

/* ---------- Control de cifras ---------- */

export type CifraSinRespaldo = { texto: string; motivo: "no_esta" | "otra_empresa" };

/**
 * Cifras de un texto redactado que no salen de la evidencia citada.
 * «otra_empresa»: la cifra existe en el perfil, pero en otra experiencia que la citada (atribución incorrecta).
 */
export function cifrasSinRespaldo(texto: string, citados: string[], career: CareerProfile): CifraSinRespaldo[] {
  const porId = new Map(career.evidencias.map((e) => [e.id, e]));
  const propias = citados.flatMap((id) => porId.get(id)?.metricas ?? []);
  const out: CifraSinRespaldo[] = [];
  for (const m of extraerMetricas(texto)) {
    if (propias.some((p) => mismaMetrica(p, m))) continue;
    const enOtra = career.evidencias.some((e) => !citados.includes(e.id) && e.metricas.some((p) => mismaMetrica(p, m)));
    out.push({ texto: m.texto, motivo: enOtra ? "otra_empresa" : "no_esta" });
  }
  return out;
}

/** Años que afirma un texto ("15+ years", "más de 10 años") por encima de lo calculado. */
export function aniosInflados(texto: string, career: CareerProfile): { texto: string; dice: number; calculado: number }[] {
  const out: { texto: string; dice: number; calculado: number }[] = [];
  const re = /\b(?:over |more than |más de |mas de |\+)?(\d{1,2})\+?\s?(?:years|años|anos|yrs)\b(?:\s(?:of|de)\s([a-záéíóúñ ]{0,30}))?/gi;
  for (const m of texto.matchAll(re)) {
    const dice = Number(m[1]);
    const lider = /\b(leadership|liderazgo|liderando|leading|managing|management|gestión|gestion|people)\b/i.test(m[2] ?? "");
    const calculado = lider ? career.anios.liderazgo : career.anios.experiencia;
    // Redondear hacia arriba un año incompleto se acepta ("casi 10" → "10 años").
    if (dice > Math.ceil(calculado)) out.push({ texto: m[0].trim(), dice, calculado });
  }
  return out;
}
