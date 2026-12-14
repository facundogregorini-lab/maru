import { sessionEmail } from "../auth";
import { FREE_LIMITS, type UsageKind } from "../plans";
import { SITE_URL } from "../site";
import { withPlanModel } from "../planModel";
import { allowUsage, billingReady, hasPaidPlan, takeUsage, usesPlanModel } from "./server";

export const billingJson = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
export function billingSession(req: Request): string | null {
  const origin = req.headers.get("origin");
  if (req.method !== "GET" && origin && origin !== new URL(req.url).origin) return null;
  try {
    const email = sessionEmail(req);
    const expected = req.headers.get("X-Maru-Account");
    return expected && expected !== email ? null : email;
  } catch { return null; }
}
export const loginRequired = () => billingJson({ error: "Ingresá con Google para continuar.", code: "AUTH_REQUIRED" }, 401);
/**
 * Toda acción que llama a una API paga (IA) exige cuenta, con o sin cobro encendido: sin sesión no se gasta nada.
 * Devuelve la respuesta 401 para cortar, o null si hay sesión.
 */
export function requireLogin(req: Request): Response | null {
  return billingSession(req) ? null : loginRequired();
}
export async function planGuard(req: Request, kind?: UsageKind): Promise<Response | null> {
  const email = billingSession(req);
  if (!email) return loginRequired();
  if (!billingReady() || !kind) return null;
  try {
    if (await allowUsage(email, kind)) return null;
    return billingJson({ error: "Llegaste al límite gratis de hoy (o de esta semana, en entrevistas y videos). Con un plan de Maru no tenés que esperar.", code: "PLAN_LIMIT", upgradeUrl: "/precios" }, 429);
  } catch { return billingJson({ error: "No pudimos verificar tu plan. Probá en un momento.", code: "PLAN_UNAVAILABLE" }, 503); }
}
/** Funciones exclusivas del plan: true con cobro apagado o plan activo. Si no se puede verificar, se trata como gratis. */
export async function paidFeatures(req: Request): Promise<boolean> {
  if (!billingReady()) return true;
  const email = billingSession(req);
  if (!email) return false;
  try { return await hasPaidPlan(email); } catch { return false; }
}

/**
 * Sesión de Maru que manda la extensión de Chrome (credentials: "include"). No se compara el origen: la extensión
 * pide desde chrome-extension://, y la cookie SameSite=Lax no viaja en POST desde otros sitios.
 */
function extensionEmail(req: Request): string | null {
  try { return sessionEmail(req); } catch { return null; }
}
/** Lo que usa la extensión llama a la IA: exige la sesión de Maru abierta en ese Chrome. */
export function extensionLoginRequired(req: Request): Response | null {
  if (extensionEmail(req)) return null;
  return billingJson(
    { error: "Para usar la extensión, ingresá en Maru con Google en este Chrome y probá de nuevo.", code: "AUTH_REQUIRED", loginUrl: `${SITE_URL}/api/auth/google?next=/extension` },
    401,
  );
}
/**
 * Cupo de la extensión de Chrome en el plan gratis: 4 autocompletados y 3 búsquedas de contactos por día, contados por cuenta
 * (un plan pago usa el límite del plan). Exige la sesión de Maru en ese Chrome.
 */
export async function extensionGuard(req: Request, kind: "autofill" | "contactos" = "autofill"): Promise<{ blocked: Response | null; remaining: number | null; limit: number }> {
  const limit = FREE_LIMITS[kind].limit;
  const login = extensionLoginRequired(req);
  if (login) return { blocked: login, remaining: null, limit };
  if (!billingReady()) return { blocked: null, remaining: null, limit };
  const email = extensionEmail(req)!;
  try {
    const r = await takeUsage(email, kind);
    if (r.ok) return { blocked: null, remaining: r.remaining, limit };
    const error = kind === "contactos" ? `Usaste las ${limit} búsquedas de contactos gratis de hoy. Se renuevan a las 0 h.` : `Usaste los ${limit} autocompletados gratis de hoy. Se renuevan a las 0 h.`;
    return {
      blocked: billingJson({ error, code: "PLAN_LIMIT", upgradeUrl: `${SITE_URL}/precios`, remaining: 0, limit }, 429),
      remaining: 0,
      limit,
    };
  } catch { return { blocked: billingJson({ error: "No pudimos verificar tu plan. Probá en un momento.", code: "PLAN_UNAVAILABLE" }, 503), remaining: null, limit }; }
}

/** Corre la ruta con Opus si la sesión es de una cuenta con plan (ver usesPlanModel). Sólo elige el modelo: no autoriza nada. */
export async function withAccountModel<T>(req: Request, fn: () => Promise<T>): Promise<T> {
  let email: string | null = null;
  try { email = sessionEmail(req); } catch { email = null; }
  return withPlanModel(await usesPlanModel(email), fn);
}
