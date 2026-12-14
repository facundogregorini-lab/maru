import { SESSION_COOKIE, createSessionToken } from "@/lib/auth";

/** Cookie de sesión válida (las rutas que usan IA exigen cuenta). */
export const sessionCookie = (email = "ana@example.com") => `${SESSION_COOKIE}=${createSessionToken(email)}`;

/** Encabezados con sesión, sumados a los que ya traiga el pedido. */
export const signedIn = (headers: Record<string, string> = {}, email?: string) => ({ ...headers, cookie: sessionCookie(email) });
