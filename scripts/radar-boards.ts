/**
 * Bolsas del Radar para el inventario de Match (pedido del dueño, 01/12/2026).
 *
 *   npx tsx scripts/radar-boards.ts
 *
 * Lee de Upstash las empresas que alguien sigue en el Radar y su bolsa verificada, y escribe
 * data/match/radar-boards.json con la empresa y la bolsa (nunca quién la sigue). match-sync.ts las suma a las del
 * directorio y de ellas toma sólo los avisos que se pueden tomar desde Argentina (src/lib/match/radarBoards.ts).
 *
 * Necesita KV_REST_API_URL y KV_REST_API_TOKEN (secrets de GitHub Actions). Sin ellas, o si la base no responde,
 * sale sin tocar el archivo: la sincronización sigue con la última lista.
 */
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { entryFromRadarSource, type RadarBoardEntry, type RadarBoardsFile } from "../src/lib/match/radarBoards";
import { radarRepos } from "../src/lib/radar/repo";

const FILE = path.join(process.cwd(), "data", "match", "radar-boards.json");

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

main().catch((err) => {
  // No frena la sincronización: queda la lista anterior.
  console.error(`No se pudieron leer las bolsas del Radar: ${err instanceof Error ? err.message : err}`);
  process.exitCode = 0;
});
