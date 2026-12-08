/**
 * Respuestas de la API de Resend. Si un envío falla, deja el motivo en el log de Vercel para poder
 * diagnosticarlo (dominio sin verificar, clave sin permiso, remitente inválido, etc.). Nunca loguea
 * direcciones de email: el repo es público y los logs no deben tener datos personales.
 */

/** Reemplaza cualquier dirección de email por «[email]». */
export const redactEmails = (s: string) => s.replace(/[^\s<>()"',;:]+@[^\s<>()"',;:]+/g, "[email]");

/** `true` si Resend aceptó el envío. Si no, loguea estado y motivo (sin emails) y devuelve `false`. */
export async function resendAccepted(res: Response | null, where: string): Promise<boolean> {
  if (res?.ok) return true;
  if (!res) {
    console.warn(`[resend] ${where}: sin respuesta (timeout o red)`);
    return false;
  }
  let detail = "";
  try {
    const body = (await res.json()) as { name?: unknown; message?: unknown };
    detail = [body?.name, body?.message].filter((v) => typeof v === "string" && v).join(": ");
  } catch {
    // Resend no devolvió JSON: alcanza con el estado.
  }
  console.warn(`[resend] ${where}: ${res.status}${detail ? ` ${redactEmails(detail).slice(0, 300)}` : ""}`);
  return false;
}
