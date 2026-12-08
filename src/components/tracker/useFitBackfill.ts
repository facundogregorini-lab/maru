"use client";

import { useEffect, useRef, useState } from "react";
import { loadMatch } from "@/lib/match/clientStore";
import type { RankedItem } from "@/lib/match/ranking";
import { ATTEMPTS_KEY, hintFor, matchBack, pendingFit, type Attempts, type FitHint } from "@/lib/odds/backfill";
import { trackFitFromMatch } from "@/lib/odds/fit";
import { load, save } from "@/lib/storage";
import { setFit, type TrackItem } from "@/lib/tracker";

/**
 * Completa el encaje de las tarjetas viejas que vinieron de Match: un solo pedido al ranking por reglas (sin IA), con
 * esas búsquedas como guardadas. Se hace una vez por tarjeta; si no aparece, se reintenta a la semana.
 * Devuelve, para cada tarjeta sin encaje, por qué no lo tiene.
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
    if (!profile || !prefs) {
      setHasProfile(false);
      return;
    }
    const todo = pendingFit(items, prev, Date.now()).slice(0, 200);
    if (!todo.length) return;
    setRunning(true);
    (async () => {
      try {
        const res = await fetch("/api/match/ranking", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // Sin descartadas ni filtros: sólo interesa el puntaje de estas búsquedas. Sin IA: no consume proveedores.
          body: JSON.stringify({ profile, prefs, interactions: { saved: todo.map((t) => t.id), discarded: [] }, filters: {}, limit: 10, ia: false }),
        });
        if (!res.ok) return; // sin respuesta no se marca nada: se reintenta en la próxima visita
        const data = (await res.json()) as { saved?: RankedItem[] };
        const found = matchBack(todo, data.saved ?? []);
        const now = Date.now();
        const next: Attempts = { ...prev };
        for (const t of todo) {
          const item = found.get(t.id);
          next[t.id] = { at: now, found: !!item };
          if (item) setFit(t.id, trackFitFromMatch(item));
        }
        save(ATTEMPTS_KEY, next);
        setAttempts(next);
      } catch {
        // sin red: se reintenta la próxima vez
      } finally {
        setRunning(false);
      }
    })();
  }, [items]);

  return (it) => hintFor(it, { hasProfile, running, attempts });
}
