import { linkedinJobId } from "./apify";
import { sourceById } from "./sources";
import type { StoredPosting } from "./types";

/**
 * Búsquedas directo de la empresa: las leímos del sitio de empleos (ATS) de la empresa y no las vimos publicadas
 * en LinkedIn. No afirmamos que no estén en LinkedIn: sólo que nosotros no las encontramos ahí.
 * Desde el 01/12/2026 van en el mismo ranking para todos (con o sin plan); sólo llevan una etiqueta en la tarjeta.
 */

const LINKEDIN_SOURCES = new Set(["apify-linkedin", "fantastic_jb"]);
const LINKEDIN_URL = /(^|\/\/|\.)linkedin\.com\//i;

const fromLinkedin = (p: StoredPosting) =>
  LINKEDIN_SOURCES.has(p.sourceId) || LINKEDIN_URL.test(p.sourceUrl) || LINKEDIN_URL.test(p.applyUrl) || !!linkedinJobId(p.sourceUrl);
/** El ATS del empleador, leído directo o por el índice de Fantastic.jobs de sitios de empresas. */
const fromEmployerAts = (p: StoredPosting) => p.sourceId === "fantastic_ats" || sourceById(p.sourceId)?.kind === "ats";

/** true si todas las publicaciones vienen del ATS de la empresa y ninguna de LinkedIn. */
export function isHiddenOpportunity(posts: StoredPosting[]): boolean {
  return posts.length > 0 && posts.every((p) => fromEmployerAts(p) && !fromLinkedin(p));
}
