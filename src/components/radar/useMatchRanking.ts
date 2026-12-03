"use client";

import { useEffect, useState } from "react";
import { loadMatch, refinedRecently, searchHash, type MatchState } from "@/lib/match/clientStore";
import { readLast, writeLast } from "@/lib/lastView";
import type { RankOutput, RankedItem } from "@/lib/match/ranking";
import { post } from "../ui";

const LIMIT = 120;
const LAST_MS = 6 * 60 * 60_000;

/**
 * El ranking de Match de la persona para Radar › Match y Alertas: el mismo pedido que /match, que reusa el afinado con
 * IA de hoy si hay (si no, el orden por reglas: no suma llamadas a la IA). Con los mismos criterios, lo último que se
 * vio (lastView.ts). `state` null: todavía no se leyó; sin perfil o preferencias, `ranked` queda null.
 */
export function useMatchRanking(): { state: MatchState | null; ranked: RankedItem[] | null; error: string } {
  const [state] = useState(() => (typeof window === "undefined" ? null : loadMatch()));
  const [ranked, setRanked] = useState<RankedItem[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!state?.profile || !state.prefs) return;
    const body = { profile: state.profile, prefs: state.prefs, interactions: state.interactions, filters: {}, external: state.external, limit: LIMIT };
    const refined = refinedRecently(searchHash(JSON.stringify({ profile: state.profile, prefs: state.prefs })));
    const key = JSON.stringify({ body, refined });
    const last = readLast<RankedItem[]>("match:radar", key, LAST_MS);
    if (last) return setRanked(last);
    post<RankOutput>("/api/match/ranking", refined ? body : { ...body, ia: false })
      .then((r) => {
        writeLast("match:radar", key, r.eligible);
        setRanked(r.eligible);
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No pudimos traer las búsquedas de Match."));
  }, [state]);
  return { state, ranked, error };
}
