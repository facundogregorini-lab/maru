import type { DetectedJob } from "./service";

/**
 * Lista de Oportunidades para la página. Con cientos de empresas el radar junta más de 20.000 vacantes abiertas:
 * mandarlas todas pesaba decenas de MB y la página no las puede mostrar. Se mandan como mucho PAGE_MAX_JOBS, elegidas
 * en este orden: las que ya tienen match (o una marca de la persona), las de empresas P1, las relevantes del primer
 * corte, las que hay que verificar y después el resto, siempre en el orden que ya trae el servidor (acción, prioridad,
 * novedad). El resumen del corte sigue contando todas. El digest y las alertas no pasan por acá: leen la lista entera.
 */
export const PAGE_MAX_JOBS = 2500;

const group = (j: DetectedJob): number => {
  if (j.match) return 0;
  if (j.priority === "P1") return 1;
  if (!j.triage) return 2;
  if (j.triage.tier === "relevante") return 2;
  if (j.triage.tier === "a_verificar") return 3;
  return 4;
};

/** Sólo los campos que usan la lista y el detalle (sin historial ni datos internos del índice). */
export function slimJob(j: DetectedJob) {
  return {
    id: j.id,
    companyId: j.companyId,
    companyName: j.companyName,
    title: j.title,
    url: j.url,
    location: j.location,
    remoteType: j.remoteType,
    publishedAt: j.publishedAt,
    firstSeenAt: j.firstSeenAt,
    status: j.status,
    priority: j.priority,
    industries: j.industries,
    match: j.match,
    action: j.action,
    triage: j.triage,
  };
}
export type PageJob = ReturnType<typeof slimJob>;

export function pageList(jobs: DetectedJob[], max = PAGE_MAX_JOBS): { jobs: PageJob[]; omitted: number; totalOpen: number } {
  const picked = jobs
    .map((j, i) => ({ j, i, g: group(j) }))
    .sort((a, b) => a.g - b.g || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map(({ j }) => slimJob(j));
  return { jobs: picked, omitted: jobs.length - picked.length, totalOpen: jobs.length };
}
