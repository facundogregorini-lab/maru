import { sessionEmail } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
import { upsertAccountTracker } from "@/lib/trackerServer";
import { z } from "zod";

export const runtime = "nodejs";

const Body = z.object({
  url: z.string().url().max(2000),
  title: z.string().max(300),
  company: z.string().max(200).optional(),
  ats: z.string().max(40).optional(),
  /** Link del aviso de la postulación que armó en Maru (el de la tarjeta), si la extensión la reconoció. */
  jobUrl: z.string().url().max(2000).optional(),
  /** completada: la extensión completó el formulario (paso «Formulario»). enviada (por defecto): la persona la envió. */
  stage: z.enum(["completada", "enviada"]).optional(),
});

/**
 * La extensión avisa del formulario de una postulación: al completarlo suma el paso «Formulario con la extensión»
 * y, si la persona eligió guardarla al enviarla, la pasa a Postulada. Va al seguimiento de su cuenta. Sin sesión,
 * 401: al enviar, la extensión abre /seguimiento?add= como antes; al completar, no hace nada.
 */
export async function POST(req: Request) {
  let email: string | null = null;
  try { email = sessionEmail(req); } catch { email = null; }
  if (!email) return Response.json({ error: "Ingresá en Maru para guardar en tu seguimiento.", code: "AUTH_REQUIRED" }, { status: 401 });
  if (!dbConfigured()) return Response.json({ error: "El seguimiento en la cuenta no está disponible.", code: "SYNC_UNAVAILABLE" }, { status: 503 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Faltan datos de la postulación.", code: "BAD_REQUEST" }, { status: 400 });
  const { url, title, company, jobUrl, stage = "enviada" } = parsed.data;
  const item = await upsertAccountTracker(email, {
    title: title.trim() || "Postulación",
    company: company?.trim() ?? "",
    jobUrl: jobUrl || url,
    artifact: "extension",
    matchByName: true,
    ...(stage === "enviada" ? { status: "postulada" as const } : {}),
  });
  if (item) return Response.json({ ok: true, id: item.id });
  return Response.json({ error: "No pudimos guardar en tu seguimiento. Probá de nuevo.", code: "SYNC_CONFLICT" }, { status: 409 });
}
