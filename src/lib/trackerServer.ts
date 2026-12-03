import { readDocs, writeDoc } from "./sync/server";
import { upsertInto, type TrackInput, type TrackItem } from "./tracker";

/**
 * Crea o actualiza una tarjeta del seguimiento guardado en la cuenta (el mismo documento que se sincroniza con
 * el navegador). Reintenta si otro dispositivo escribió en el medio. null: no se pudo guardar.
 */
export async function upsertAccountTracker(email: string, input: TrackInput): Promise<TrackItem | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const stored = (await readDocs(email)).tracker;
    const items = Array.isArray(stored?.data) ? (stored.data as TrackItem[]) : [];
    const out = upsertInto(items, input);
    if (!out) return null;
    const res = await writeDoc(email, "tracker", out.items, stored?.updatedAt ?? 0);
    if (res.ok) return out.item;
  }
  return null;
}
