/**
 * Bolsas del Radar para el inventario de Match (pedido del dueño, 01/12/2026).
 *
 *   npx tsx scripts/radar-boards.ts
 *
 * Lee de Upstash las empresas que alguien sigue en el Radar y su bolsa verificada, y escribe
 * data/match/radar-boards.json con la empresa y la bolsa (nunca quién la sigue). match-sync.ts las suma a las del
 * directorio y de ellas toma sólo los avisos que se pueden tomar desde Argentina (src/lib/match/radarBoards.ts).
 *
 * También escribe data/match/radar-jobs.json con los avisos abiertos que el Radar ya leyó en páginas que Match no sabe
 * leer (careers propias, Personio, Workable): la sync los suma sin pedir nada a la red (pedido del dueño, 03/12/2026).
 *
 * Necesita KV_REST_API_URL y KV_REST_API_TOKEN (secrets de GitHub Actions). Sin ellas, o si la base no responde,
 * sale sin tocar el archivo: la sincronización sigue con la última lista.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { entryFromRadarSource, radarOnlySource, type RadarBoardEntry, type RadarBoardsFile, type RadarJobsCompany, type RadarJobsFile } from "../src/lib/match/radarBoards";
import { radarRepos } from "../src/lib/radar/repo";

const FILE = path.join(process.cwd(), "data", "match", "radar-boards.json");
const JOBS_FILE = path.join(process.cwd(), "data", "match", "radar-jobs.json");
const CHUNK = 100;

async function main() {
  if (!(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL) || !(process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN)) {
    console.log("Sin credenciales de Upstash: se mantiene la lista anterior de bolsas del Radar.");
    return;
  }
  const repos = radarRepos();
  const ids = await repos.followed.all();
  const [companies, sources] = await Promise.all([repos.companies.getMany(ids), repos.sources.forCompanies(ids)]);
  const names = new Map(companies.filter((c) => !!c).map((c) => [c!.id, c!.name]));
  const seen = new Set<string>();
  const boards: RadarBoardEntry[] = [];
  for (const id of ids) {
    for (const s of sources[id] ?? []) {
      const e = entryFromRadarSource(s, names.get(id) ?? "");
      if (!e) continue;
      const key = `${e.sourceId}:${e.slug.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      boards.push(e);
    }
  }
  boards.sort((a, b) => `${a.sourceId}:${a.slug}`.localeCompare(`${b.sourceId}:${b.slug}`));
  await writeRadarJobs(ids, names, sources);

  let previous: RadarBoardsFile | null = null;
  try {
    previous = JSON.parse(await readFile(FILE, "utf8")) as RadarBoardsFile;
  } catch {
    previous = null;
  }
  // Una lectura vacía con una lista anterior llena es más probable un problema de la base que el radar vacío.
  if (!boards.length && previous?.boards.length) {
    console.log("La lectura del Radar vino vacía: se mantiene la lista anterior.");
    return;
  }
  if (previous && JSON.stringify(previous.boards) === JSON.stringify(boards)) {
    console.log(`Bolsas del Radar sin cambios (${boards.length}).`);
    return;
  }
  const out: RadarBoardsFile = { generatedAt: new Date().toISOString(), boards };
  const tmp = `${FILE}.tmp`;
  await writeFile(tmp, JSON.stringify(out, null, 2) + "\n");
  await rename(tmp, FILE);
  const by = boards.reduce<Record<string, number>>((acc, b) => ({ ...acc, [b.sourceId]: (acc[b.sourceId] ?? 0) + 1 }), {});
  console.log(`Bolsas del Radar: ${boards.length} de ${ids.length} empresas seguidas (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(", ")}).`);
}

type Repos = ReturnType<typeof radarRepos>;
type SourcesByCompany = Awaited<ReturnType<Repos["sources"]["forCompanies"]>>;

/** Avisos abiertos de las fuentes que sólo el Radar sabe leer, con su descripción. */
async function writeRadarJobs(ids: string[], names: Map<string, string>, sources: SourcesByCompany) {
  const repos = radarRepos();
  const byCompany = new Map<string, string[]>();
  for (const id of ids) {
    const own = (sources[id] ?? []).filter(radarOnlySource).map((s) => s.id);
    if (own.length) byCompany.set(id, own);
  }
  const sourceIds = [...byCompany.values()].flat();
  const indexes = new Map<string, NonNullable<Awaited<ReturnType<Repos["jobs"]["readIndexes"]>>[number]>>();
  for (let i = 0; i < sourceIds.length; i += CHUNK) {
    const part = sourceIds.slice(i, i + CHUNK);
    const docs = await repos.jobs.readIndexes(part);
    docs.forEach((d, k) => d && indexes.set(part[k], d));
  }
  const companies: RadarJobsCompany[] = [];
  for (const [companyId, own] of byCompany) {
    const jobs = own.flatMap((sid) => Object.values(indexes.get(sid)?.jobs ?? {})).filter((j) => j.status === "open" && /^https:\/\//i.test(j.url));
    if (!jobs.length) continue;
    const descs: (string | null)[] = [];
    for (let i = 0; i < jobs.length; i += CHUNK) descs.push(...(await repos.jobs.readDescriptions(jobs.slice(i, i + CHUNK).map((j) => j.id))));
    const key = companyId.toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);
    if (!key) continue;
    companies.push({
      key,
      name: (names.get(companyId) ?? "").trim().slice(0, 120) || key,
      jobs: jobs
        .map((j, k) => ({
          id: j.id,
          title: j.title.slice(0, 200),
          url: j.url,
          location: j.location.slice(0, 200),
          remoteType: j.remoteType,
          ...(j.department ? { department: j.department.slice(0, 120) } : {}),
          publishedAt: j.publishedAt,
          ...(descs[k] ? { description: descs[k]!.slice(0, 6000) } : {}),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    });
  }
  companies.sort((a, b) => a.key.localeCompare(b.key));
  let previous: RadarJobsFile | null = null;
  try {
    previous = JSON.parse(await readFile(JOBS_FILE, "utf8")) as RadarJobsFile;
  } catch {
    previous = null;
  }
  if (!companies.length && previous?.companies.length) {
    console.log("Los avisos del Radar vinieron vacíos: se mantiene la lista anterior.");
    return;
  }
  if (previous && JSON.stringify(previous.companies) === JSON.stringify(companies)) {
    console.log(`Avisos del Radar sin cambios (${companies.length} empresas).`);
    return;
  }
  const out: RadarJobsFile = { generatedAt: new Date().toISOString(), companies };
  await writeFile(`${JOBS_FILE}.tmp`, JSON.stringify(out) + "\n");
  await rename(`${JOBS_FILE}.tmp`, JOBS_FILE);
  console.log(`Avisos del Radar: ${companies.reduce((n, c) => n + c.jobs.length, 0)} de ${companies.length} empresas (careers propias, Personio, Workable).`);
}

main().catch((err) => {
  // No frena la sincronización: queda la lista anterior.
  console.error(`No se pudieron leer las bolsas del Radar: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 0;
});
