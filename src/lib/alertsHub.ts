/**
 * Qué cuenta como nuevo en la bandeja de Alertas (pedido del dueño, 03/12/2026): las búsquedas de Match que aparecieron
 * después de la última visita a Alertas (la primera vez, la última semana) y superan el puntaje mínimo. Puro.
 */
const WEEK_MS = 7 * 86_400_000;

export function newSince<T extends { score: number; firstSeenAt: string; publishedAt: string | null }>(items: T[], since: string | null, minScore: number, now = Date.now()): T[] {
  const from = since ? Date.parse(since) : now - WEEK_MS;
  const seen = (i: T) => {
    const t = Date.parse(i.firstSeenAt || i.publishedAt || "");
    return Number.isFinite(t) ? t : 0;
  };
  return items.filter((i) => i.score >= minScore && seen(i) > from).sort((a, b) => b.score - a.score || seen(b) - seen(a));
}
