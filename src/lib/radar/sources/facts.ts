import { familyFromTitle } from "../../match/extract";
import { FAMILY_LABEL } from "../../match/labels";
import { placesIn } from "../match/eligibility";
import { radarRepos } from "../repo";
import type { JobOpening } from "../types";

/**
 * Datos verificables de una empresa a partir de sus vacantes leídas de la fuente oficial: áreas con más búsquedas
 * y región (LatAm o Global, como el Sheet). Sólo completa campos vacíos.
 */

const LATAM = new Set(["AR", "BR", "CL", "UY", "CO", "MX", "PE", "PY", "BO", "EC", "VE", "CR", "PA", "GT"]);

export function topAreas(jobs: Pick<JobOpening, "department" | "title">[], max = 5): string[] {
  const counts = new Map<string, number>();
  const withDept = jobs.filter((j) => j.department.trim()).length;
  for (const j of jobs) {
    // El área que publica la fuente; si no la da (Greenhouse sin content), la familia del puesto según el título.
    const fam = familyFromTitle(j.title);
    const d = withDept >= jobs.length / 2 ? j.department.trim() : fam !== "otros" ? FAMILY_LABEL[fam] : "";
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  return [...counts].filter(([, n]) => n >= 2 || counts.size <= 3).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([d]) => d);
}

export function regionFrom(headquarters: string, jobs: Pick<JobOpening, "location">[]): string {
  const hq = placesIn(headquarters).countries;
  if (hq.length) return hq.some((c) => LATAM.has(c)) ? "LatAm" : "Global";
  const countries = jobs.flatMap((j) => placesIn(j.location).countries);
  if (!countries.length) return "";
  return countries.filter((c) => LATAM.has(c)).length / countries.length >= 0.5 ? "LatAm" : "Global";
}

export async function companyFacts(companyId: string, open: JobOpening[]): Promise<void> {
  const repos = radarRepos();
  const [c] = await repos.companies.getMany([companyId]);
  if (!c) return;
  const next = { ...c };
  let changed = false;
  if (!next.suggestedAreas.length) {
    const areas = topAreas(open);
    if (areas.length) {
      next.suggestedAreas = areas;
      changed = true;
    }
  }
  if (!next.region) {
    const r = regionFrom(next.headquarters, open);
    if (r) {
      next.region = r;
      changed = true;
    }
  }
  if (changed) await repos.companies.saveMany([{ ...next, updatedAt: new Date().toISOString() }]);
}
