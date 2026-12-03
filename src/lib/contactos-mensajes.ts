/**
 * Notas y mensajes de «Contactos de la vacante» (0.6.0): las partes fijas se arman en código, no las escribe la IA.
 * - Nota (≤ 200): saludo con el nombre + «ya apliqué a <título exacto>» + pitch de una línea (IA) + cierre fijo.
 *   Si no entra, se acorta sólo el pitch; el aviso de que aplicó y el cierre nunca se recortan.
 * - Mensaje (400 a 700): saludo + cuerpo (IA: logro con números, vínculo, y en 1.er grado el pedido de referral) +
 *   cierre fijo con las ofertas concretas, que ya dice que aplicó.
 * - Idioma por destinatario, con reglas (`elegirIdioma`), y variante del español según dónde está quien lo recibe.
 * Los textos fijos están en estas constantes para cambiarlos sin tocar el prompt.
 */

export const IDIOMAS = ["en", "es", "pt"] as const;
export type Idioma = (typeof IDIOMAS)[number];
export const VARIANTES = ["voseo", "tu", "peninsular"] as const;
export type Variante = (typeof VARIANTES)[number];

export const NOTA_MAX = 200;
export const MENSAJE_MIN = 400;
export const MENSAJE_MAX = 700;

/** Cierre fijo de la nota de invitación. */
export const CIERRE_NOTA: Record<Idioma, string> = {
  en: "Anything else I can share to help the process, happy to!",
  es: "Si puedo aportar algo más al proceso, ¡con gusto!",
  pt: "Se puder ajudar com algo mais no processo, conte comigo!",
};

/** Cierre fijo del mensaje para cuando acepte: dice que ya aplicó y ofrece referencias, un caso o una llamada. */
export const CIERRE_MENSAJE: Record<Idioma, string> = {
  en: "I've already applied through the site, so this is just to put a face to the name. If there's anything else I can share on my side (references, a case study, a quick call), I'm 100% happy to help the process however is most useful.",
  es: "Ya me postulé por la web; te escribo solo para ponerle cara al nombre. Si hay algo más que pueda compartir de mi lado (referencias, un caso, una llamada corta), feliz de aportar al proceso como sea más útil.",
  pt: "Já me candidatei pelo site; escrevo só para me apresentar. Se houver algo mais que eu possa compartilhar (referências, um case, uma ligação rápida), fico feliz em ajudar no processo como for mais útil.",
};

/** Para contactos de 1.er grado: va después del pedido de referral, antes del cierre. */
export const LISTO_PARA_REFERIR: Record<Idioma, string> = {
  en: "I have a 3-line summary + CV ready so it takes you 30 seconds.",
  es: "Tengo listo un resumen de 3 líneas + CV para que te lleve 30 segundos.",
  pt: "Tenho pronto um resumo de 3 linhas + CV para te tomar só 30 segundos.",
};

/**
 * Para un contacto tuyo que conoce a quien decide o a recruiting (0.8.1): el cuerpo pide la presentación y este cierre
 * ofrece el material para reenviar. Reemplaza al cierre de siempre: con un contacto propio no hace falta «ponerle cara».
 */
export const CIERRE_PRESENTAR: Record<Idioma, string> = {
  en: "I've already applied through the site. If you're comfortable making the intro, I have a 3-line summary + CV ready to forward, and no worries at all if it's not a good moment.",
  es: "Ya me postulé por la web. Si te queda cómodo presentarnos, tengo listo un resumen de 3 líneas + CV para reenviar, y si no es buen momento, ningún problema.",
  pt: "Já me candidatei pelo site. Se ficar confortável para você fazer a apresentação, tenho pronto um resumo de 3 linhas + CV para encaminhar, e se não for um bom momento, sem problema.",
};

/** Saludo y aviso de que ya aplicó, con el título exacto. */
export const SALUDO: Record<Idioma, (nombre: string) => string> = {
  en: (n) => `Hi ${n},`,
  es: (n) => `Hola ${n},`,
  pt: (n) => `Oi ${n},`,
};
export const YA_APLICO: Record<Idioma, (puesto: string) => string> = {
  en: (p) => `I just applied to ${p}.`,
  es: (p) => `acabo de postularme a ${p}.`,
  pt: (p) => `acabei de me candidatar para ${p}.`,
};

const one = (s: string) => String(s || "").replace(/\s+/g, " ").trim();

/** Nombre de pila para el saludo: «Saqib M.» → «Saqib», «Dra. Ana López, MBA» → «Ana». */
export function nombreDePila(nombre: string): string {
  const words = one(nombre)
    .replace(/[^\p{L}\p{M}\s'.-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w && !/^(dr|dra|lic|ing|mr|mrs|ms|prof)\.?$/i.test(w));
  return (words[0] || one(nombre)).replace(/\.$/, "");
}

/* ---------- Nota ---------- */

/** Abreviaturas para que el pitch entre, en el orden en que se prueban. */
const ABREVIAR: [RegExp, string][] = [
  [/\byears\b/gi, "yrs"],
  [/\baños\b/gi, "a."],
  [/\s+and\s+/gi, " & "],
  [/\s+y\s+/gi, " & "],
  [/\s+e\s+/gi, " & "],
  [/\bexperience\b/gi, "exp."],
  [/\bexperiencia\b/gi, "exp."],
  [/\bmarketing\b/gi, "mktg"],
];

function armar(idioma: Idioma, nombre: string, puesto: string, pitch: string): string {
  return [SALUDO[idioma](nombre), YA_APLICO[idioma](one(puesto)), one(pitch), CIERRE_NOTA[idioma]].filter(Boolean).join(" ");
}

/** Termina el pitch con punto (o el signo que traiga). */
const conPunto = (s: string) => (s && !/[.!?…]$/.test(s) ? `${s}.` : s);

/**
 * La nota con sus cuatro partes. Si pasa de 200 caracteres, se acorta sólo el pitch: abreviaturas, después se sacan
 * partes desde el final («, », « & », « · ») y, si hace falta, se corta en una palabra. Nunca se tocan el aviso de que
 * aplicó ni el cierre. Si aun sin pitch no entra (un título muy largo), queda sin pitch y `excede` lo avisa.
 */
export function armarNota(idioma: Idioma, nombre: string, puesto: string, pitchRaw: string): { nota: string; excede: boolean; pitch: string } {
  const pila = nombreDePila(nombre);
  let pitch = conPunto(one(pitchRaw));
  const fits = (p: string) => armar(idioma, pila, puesto, p).length <= NOTA_MAX;
  if (!fits(pitch)) {
    for (const [re, to] of ABREVIAR) {
      pitch = pitch.replace(re, to);
      if (fits(pitch)) break;
    }
  }
  while (!fits(pitch) && /,|&| · |;/.test(pitch)) {
    pitch = conPunto(pitch.replace(/\s*(,|&| · |;)[^,&·;]*$/, "").trim());
  }
  if (!fits(pitch)) {
    const room = NOTA_MAX - armar(idioma, pila, puesto, "").length - 2;
    const cut = room > 10 ? pitch.slice(0, room) : "";
    pitch = cut ? conPunto(cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length).replace(/[,;:&–-]+$/, "").trim()) : "";
  }
  const nota = armar(idioma, pila, puesto, pitch);
  return { nota, excede: nota.length > NOTA_MAX, pitch };
}

/* ---------- Mensaje ---------- */

/**
 * Saludo + cuerpo + cierre fijo. A quien puede referirte (`referir`), el cierre arranca con «tengo listo un resumen
 * de 3 líneas + CV». A un contacto que puede presentarte (`presentar`), el cierre es `CIERRE_PRESENTAR`. Si pasa de
 * 700 caracteres, se recorta el cuerpo en la última oración que entra (el cierre nunca
 * se toca). Si queda corto, se deja como está: el contador lo muestra.
 */
export function armarMensaje(idioma: Idioma, nombre: string, cuerpoRaw: string, { referir = false, presentar = false } = {}): string {
  const saludo = SALUDO[idioma](nombreDePila(nombre));
  const cierre = presentar ? CIERRE_PRESENTAR[idioma] : referir ? `${LISTO_PARA_REFERIR[idioma]} ${CIERRE_MENSAJE[idioma]}` : CIERRE_MENSAJE[idioma];
  let cuerpo = one(cuerpoRaw);
  const total = (c: string) => `${saludo}\n\n${c}\n\n${cierre}`.length;
  while (total(cuerpo) > MENSAJE_MAX) {
    const sentences = cuerpo.match(/[^.!?]+[.!?]+(\s|$)/g);
    if (!sentences || sentences.length < 2) {
      const room = MENSAJE_MAX - total("") - 1;
      cuerpo = conPunto(cuerpo.slice(0, Math.max(0, room)).replace(/\s+\S*$/, ""));
      break;
    }
    cuerpo = one(sentences.slice(0, -1).join(""));
  }
  return cuerpo ? `${saludo}\n\n${cuerpo}\n\n${cierre}` : `${saludo}\n\n${cierre}`;
}

/* ---------- Idioma por destinatario ---------- */

const HISPANOS: Record<string, RegExp> = {
  ar: /\b(argentina|buenos aires|caba|c[oó]rdoba|rosario|mendoza|la plata|tucum[aá]n|mar del plata)\b/i,
  uy: /\b(uruguay|montevideo)\b/i,
  es: /\b(espa[nñ]a|spain|madrid|barcelona|valencia|sevilla|bilbao|m[aá]laga)\b/i,
  mx: /\b(m[eé]xico|mexico|cdmx|guadalajara|monterrey)\b/i,
  co: /\b(colombia|bogot[aá]|medell[ií]n|cali)\b/i,
  cl: /\b(chile|santiago de chile|regi[oó]n metropolitana)\b/i,
  pe: /\b(per[uú]|lima)\b/i,
  otros: /\b(ecuador|quito|guayaquil|venezuela|caracas|paraguay|asunci[oó]n|bolivia|costa rica|guatemala|panam[aá]|el salvador|honduras|nicaragua|rep[uú]blica dominicana|puerto rico)\b/i,
};
const LUSOS = /\b(brasil|brazil|s[aã]o paulo|rio de janeiro|belo horizonte|curitiba|porto alegre|portugal|lisboa|lisbon|porto)\b/i;

export type Region = { idioma: Idioma; pais: string } | null;

/** País o región de una ubicación o de un nombre de país. null si no es de habla hispana ni portuguesa. */
export function regionDe(texto: string): Region {
  const t = one(texto);
  if (!t) return null;
  for (const [pais, re] of Object.entries(HISPANOS)) if (re.test(t)) return { idioma: "es", pais };
  if (LUSOS.test(t)) return { idioma: "pt", pais: /brasil|brazil|s[aã]o paulo|rio de janeiro|belo horizonte|curitiba|porto alegre/i.test(t) ? "br" : "pt" };
  return null;
}

const ES_WORDS = /\b(de|del|la|las|los|el|en|y|para|con|que|gerente|l[ií]der|jef[ea]|responsable|reclutador[a]?|selecci[oó]n|talento|equipo|experiencia|desarrollo|ventas)\b/gi;
const PT_WORDS = /\b(de|do|da|dos|das|em|e|para|com|que|gerente|l[ií]der|recrutador[a]?|recrutamento|talentos|equipe|experi[eê]ncia|vendas|não|são)\b/gi;
const EN_WORDS = /\b(the|and|of|at|for|with|to|in|lead|leader|manager|head|recruiter|recruiting|talent|team|experience|sales|growth|hiring)\b/gi;

/** Idioma de un texto escrito por la persona (titular, acerca de). null si no alcanza para saber. */
export function idiomaDeTexto(texto: string): Idioma | null {
  const t = one(texto);
  if (t.length < 8) return null;
  const count = (re: RegExp) => (t.match(re) || []).length;
  const es = count(ES_WORDS) + (/[ñ¿¡]|ción\b/i.test(t) ? 2 : 0);
  const pt = count(PT_WORDS) + (/[ãõç]|ção\b/i.test(t) ? 2 : 0);
  const en = count(EN_WORDS);
  const best = Math.max(es, pt, en);
  if (best < 1) return null;
  if (en === best && en > Math.max(es, pt)) return "en";
  if (pt > es) return "pt";
  if (es > en) return "es";
  return null;
}

export type IdiomaElegido = { idioma: Idioma; variante?: Variante };

const varianteDe = (pais: string | undefined): Variante => (pais === "ar" || pais === "uy" ? "voseo" : pais === "es" ? "peninsular" : "tu");

/**
 * Idioma de la nota y el mensaje para una persona, en este orden:
 * 1. La vacante está en español o portugués → ese idioma.
 * 2. La empresa es de un país de habla hispana o portuguesa → ese idioma, salvo que la persona esté fuera de esa
 *    región y tenga el perfil en inglés.
 * 3. La persona está en un país de habla hispana (o portuguesa) y su titular o su acerca de están en ese idioma →
 *    ese idioma, aunque la empresa sea de EE. UU. Con el perfil en inglés, inglés.
 * 4. Si no, inglés.
 * Variante del español: Argentina o Uruguay, voseo; España, peninsular; resto, tú neutro (por la ubicación de la
 * persona o, si no se sabe, por el país de la empresa). El idioma de la interfaz de Maru no influye.
 */
export function elegirIdioma(input: { idiomaVacante: Idioma; paisEmpresa: string; ubicacion: string; textoPerfil: string }): IdiomaElegido {
  const empresa = regionDe(input.paisEmpresa);
  const persona = regionDe(input.ubicacion);
  const perfil = idiomaDeTexto(input.textoPerfil);
  const conVariante = (idioma: Idioma): IdiomaElegido => (idioma === "es" ? { idioma, variante: varianteDe(persona?.idioma === "es" ? persona.pais : empresa?.pais) } : { idioma });
  if (input.idiomaVacante === "es" || input.idiomaVacante === "pt") return conVariante(input.idiomaVacante);
  if (empresa) {
    const fuera = !!input.ubicacion && persona?.idioma !== empresa.idioma;
    if (!(fuera && perfil === "en")) return conVariante(empresa.idioma);
  }
  if (persona && perfil === persona.idioma) return conVariante(persona.idioma);
  return { idioma: "en" };
}
