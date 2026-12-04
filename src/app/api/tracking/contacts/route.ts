import { sessionEmail } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { MAX_CONTACTS, type TrackContact } from "@/lib/tracker";
import { upsertAccountTracker } from "@/lib/trackerServer";
import { z } from "zod";

export const runtime = "nodejs";

const Contact = z.object({
  url: z.string().url().max(300).refine((u) => /^https:\/\/([a-z]+\.)?linkedin\.com\/in\//i.test(u), "Sólo perfiles de LinkedIn"),
  name: z.string().min(1).max(120),
  role: z.string().max(200).default(""),
  kind: z.string().max(40).default(""),
  note: z.string().max(600).optional(),
  status: z.enum(["pendiente", "enviada", "mensaje", "respondio", "descartado"]).default("pendiente"),
});

const Body = z.object({
  /** Link de la vacante donde buscó (LinkedIn o el aviso). */
  url: z.string().url().max(2000),
  /** Link del aviso de la postulación que armó en Maru, si la extensión la reconoció. */
  jobUrl: z.string().url().max(2000).optional(),
  title: z.string().max(300),
  company: z.string().max(200),
  contacts: z.array(Contact).max(MAX_CONTACTS),
});

/**
 * Los responsables de la búsqueda que encontró la extensión en el LinkedIn de la persona (y a quién ya invitó)
 * quedan en la tarjeta de su seguimiento, para verlos en Maru desde cualquier navegador. Maru no contacta a nadie.
 */
export async function POST(req: Request) {
  let email: string | null = null;
  try { email = sessionEmail(req); } catch { email = null; }
  if (!email) return Response.json({ error: "Ingresá en Maru para guardar los contactos en tu seguimiento.", code: "AUTH_REQUIRED" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ error: "El seguimiento en la cuenta no está disponible.", code: "SYNC_UNAVAILABLE" }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Faltan datos de los contactos.", code: "BAD_REQUEST" }, { status: 400 });
  const { url, jobUrl, title, company, contacts } = parsed.data;
  const now = Date.now();
  const list: TrackContact[] = contacts.map((c) => ({ ...c, url: c.url.replace(/^https:\/\/([a-z]+\.)?linkedin\.com/i, "https://www.linkedin.com"), at: now }));
  const item = await upsertAccountTracker(email, { title: title.trim() || "Postulación", company: company.trim(), jobUrl: jobUrl || url, contacts: list, matchByName: true });
  if (item) return Response.json({ ok: true, id: item.id, contacts: item.contacts?.length ?? 0 });
  return Response.json({ error: "No pudimos guardar en tu seguimiento. Probá de nuevo.", code: "SYNC_CONFLICT" }, { status: 409 });
}
