import { contactLine, visible } from "../cv";
import type { CvDoc } from "../schemas";

/**
 * Validación del PDF del CV (docs/CV-V2.md, etapa 7): el texto que sale del PDF tiene que ser el del CV.
 * Un ATS lee el texto extraído, no el diseño. Si falta una línea, hay glifos rotos o el orden se mezcla,
 * el CV que ve la persona no es el que lee el sistema.
 */

export type ValidacionPdf = {
  ok: boolean;
  /** Proporción de los campos del CV que aparecen enteras en el texto del PDF (0 a 1). */
  cobertura: number;
  faltan: string[];
  /** Caracteres de reemplazo, de uso privado o de control: un texto que el ATS no puede leer. */
  glifosRotos: number;
  /** Las experiencias y sus logros salen en el orden del CV (una columna, de arriba abajo). */
  ordenOk: boolean;
  paginas: number;
  problemas: string[];
};

/** Sólo letras y números, en minúscula y sin ligaduras: así no importan los cortes de línea, guiones ni mayúsculas por CSS. */
export function normalizarPdf(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

const ROTOS = /[�-\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

/**
 * Los datos del CV, campo por campo (los templates ordenan y combinan cargo, empresa y fechas a su manera).
 * Los que son muy cortos no prueban nada.
 */
function campos(doc: CvDoc): string[] {
  const items = (xs: { text: string }[]) => xs.map((x) => x.text);
  const out = [
    doc.nombre,
    doc.titular,
    ...contactLine(doc),
    ...(visible(doc, "resumen") ? [doc.resumen] : []),
    ...(visible(doc, "logrosClave") ? items(doc.logrosClave) : []),
    ...(visible(doc, "experiencia") ? doc.experiencia.flatMap((e) => [e.cargo, e.empresa, e.ubicacion, e.periodo, ...items(e.bullets)]) : []),
    ...(visible(doc, "educacion") ? doc.educacion.flatMap((e) => [e.titulo, e.institucion, e.periodo]) : []),
    ...(visible(doc, "habilidades") ? [doc.habilidades] : []),
    ...(visible(doc, "idiomas") ? [doc.idiomas] : []),
    ...(visible(doc, "certificaciones") ? items(doc.certificaciones) : []),
  ];
  return [...new Set(out.map((x) => x.trim()).filter((x) => normalizarPdf(x).length >= 4))];
}

/** Marcas de orden dentro de la experiencia: cada puesto y sus logros, de arriba abajo. El orden de las secciones lo decide el template. */
function marcas(doc: CvDoc): string[] {
  if (!visible(doc, "experiencia")) return [];
  return doc.experiencia.flatMap((e) => [e.cargo, ...e.bullets.map((b) => b.text)]).map(normalizarPdf).filter((m) => m.length >= 8);
}

export function validarTextoPdf(extraido: string, doc: CvDoc, opts: { paginas?: number; paginasEsperadas?: number } = {}): ValidacionPdf {
  const pdf = normalizarPdf(extraido);
  const ls = campos(doc);
  const faltan = ls.filter((l) => !pdf.includes(normalizarPdf(l)));
  const cobertura = ls.length ? (ls.length - faltan.length) / ls.length : 1;
  const glifosRotos = (extraido.match(ROTOS) ?? []).length;

  // Orden: cada marca presente tiene que aparecer después de la anterior.
  let pos = -1;
  let ordenOk = true;
  for (const m of marcas(doc)) {
    const i = pdf.indexOf(m, pos + 1);
    if (i === -1) {
      if (pdf.includes(m)) ordenOk = false; // está, pero antes de lo que debería
      continue;
    }
    pos = i;
  }

  const paginas = opts.paginas ?? 0;
  const problemas: string[] = [];
  if (faltan.length) problemas.push(`Faltan ${faltan.length} de ${ls.length} datos en el texto del PDF`);
  if (glifosRotos) problemas.push(`${glifosRotos} caracteres que no se pueden leer`);
  if (!ordenOk) problemas.push("Las experiencias o sus logros salen en otro orden");
  if (opts.paginasEsperadas && paginas > opts.paginasEsperadas) problemas.push(`Tiene ${paginas} páginas y la estrategia pedía ${opts.paginasEsperadas}`);
  // Las páginas de más no invalidan el archivo: sólo se avisan.
  return { ok: cobertura >= 0.98 && !glifosRotos && ordenOk, cobertura: Math.round(cobertura * 1000) / 1000, faltan, glifosRotos, ordenOk, paginas, problemas };
}

/** Texto de cada página del PDF, con unpdf (el mismo lector que usamos para los CVs que suben las personas). */
export async function textoDePdf(bytes: Uint8Array): Promise<{ texto: string; paginas: number }> {
  const { extractText, getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes);
  const { text, totalPages } = await extractText(pdf, { mergePages: true });
  return { texto: text, paginas: totalPages };
}
