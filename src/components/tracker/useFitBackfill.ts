"use client";

import { useEffect, useRef, useState } from "react";
import { radarCached } from "@/components/radar/api";
import { loadMatch } from "@/lib/match/clientStore";
import type { RankedItem } from "@/lib/match/ranking";
import { ATTEMPTS_KEY, findFit, hintFor, isInventoryId, matchBack, pendingFit, type Attempts, type FitHint, type RadarJobLike } from "@/lib/odds/backfill";
import { load, save } from "@/lib/storage";
import { setFit, type TrackItem } from "@/lib/tracker";

type Ranking = { saved?: RankedItem[]; eligible?: RankedItem[]; pending?: RankedItem[] };

/**
 * Completa el encaje de las tarjetas viejas: un pedido al ranking de Match por reglas (sin IA), con las que tienen id
 * del inventario como guardadas, y la lista de Oportunidades del Radar (si hay sesión). Se busca una vez por tarjeta;
 * la que no aparece se reintenta a la semana. Devuelve, para cada tarjeta sin encaje, por qué no lo tiene.
 */
export function useFitBackfill(items: TrackItem[] | null): (it: TrackItem) => FitHint | undefined {
  const [running, setRunning] = useState(false);
  const [attempts, setAttempts] = useState<Attempts>({});
  const [hasProfile, setHasProfile] = useState(true);
  const started = useRef(false);

  useEffect(() => {
    if (!items || started.current) return;
    started.current = true;
    const { profile, prefs } = loadMatch();
    const prev = load<Attempts>(ATTEMPTS_KEY) ?? {};
    setAttempts(prev);
    setHasProfile(!!profile && !!prefs);
    const todo = pendingFit(items, prev, Date.now()).slice(0, 200);
    if (!todo.length) return;
    setRunning(true);
    (async () => {
      const ranking: Promise<Ranking | null> =
        profile && prefs
          ? fetch("/api/match/ranking", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              // Sin descartadas ni filtros, y las 400 mejores: se busca por id, link o puesto y empresa. Sin IA.
              body: JSON.stringify({ profile, prefs, interactions: { saved: todo.filter((t) => isInventoryId(t.id)).map((t) => t.id), discarded: [] }, filters: {}, limit: 400, ia: false }),
            })
              .then((r) => (r.ok ? (r.json() as Promise<Ranking>) : null))
              .catch(() => null)
          : Promise.resolve(null);
      // El Radar sólo responde con sesión: sin ella, se busca sólo en Match.
      const radar = radarCached<{ jobs?: RadarJobLike[] }>("/api/radar/oportunidades").catch(() => null);
      const [m, r] = await Promise.all([ranking, radar]);
      if (!m && !r) {
        setRunning(false);
        return; // sin respuesta de nadie no se marca nada: se reintenta en la próxima visita
      }
      const saved = matchBack(todo, m?.saved ?? []);
      const src = { saved, match: [...(m?.saved ?? []), ...(m?.eligible ?? []), ...(m?.pending ?? [])], radar: r?.jobs ?? [] };
      const now = Date.now();
      const next: Attempts = { ...prev };
      for (const t of todo) {
        const fit = findFit(t, src);
        next[t.id] = { at: now, found: !!fit };
        if (fit) setFit(t.id, fit);
      }
      save(ATTEMPTS_KEY, next);
      setAttempts(next);
      setRunning(false);
    })();
  }, [items]);

  return (it) => hintFor(it, { hasProfile, running, attempts });
}
