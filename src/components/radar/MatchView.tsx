"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import ScoreRing from "@/components/ScoreRing";
import { handoffToPostulacion, loadMatch, matchForHandoff, refinedRecently, searchHash } from "@/lib/match/clientStore";
import type { RankOutput, RankedItem } from "@/lib/match/ranking";
import { readLast, writeLast } from "@/lib/lastView";
import { trackRadar } from "@/lib/radar/analytics";
import { MATCH_DEFAULT_PRIORITY, followedKeys, isFollowed, radarScore } from "@/lib/radar/fromMatch";
import { DEFAULT_WEIGHTS } from "@/lib/radar/settings";
import type { TargetView } from "@/lib/radar/types";
import { upsertTracked } from "@/lib/tracker";
import { post } from "../ui";
import { radarApi, radarCached } from "./api";
import { EmptyState, Monogram, Notice, PriorityPill, Skeleton, btnDark, btnGhost, btnNeon, card } from "./ui";

const LIMIT = 120;

type Row = { item: RankedItem; score: number };

/**
 * Radar › Match (pedido del dueño, 03/12/2026): lo mejor de Match en empresas que la persona no sigue. Entran como
 * P3 y el puntaje se calcula con esa prioridad (src/lib/radar/fromMatch.ts). «Seguir empresa» la suma a Mis empresas
 * como P3. Usa el mismo ranking que /match: si hay un afinado con IA de hoy lo reusa, si no, el orden por reglas.
 */
export default function MatchView() {
  const router = useRouter();
  const [state] = useState(() => (typeof window === "undefined" ? null : loadMatch()));
  const [ranked, setRanked] = useState<RankedItem[] | null>(null);
  const [targets, setTargets] = useState<TargetView[] | null>(null);
  const [interest, setInterest] = useState(DEFAULT_WEIGHTS.interes);
  const [error, setError] = useState("");
  const [followed, setFollowed] = useState<Record<string, "saving" | "done" | string>>({});
  const [busy, setBusy] = useState("");

  useEffect(() => {
    if (!state?.profile || !state.prefs) return;
    const body = { profile: state.profile, prefs: state.prefs, interactions: state.interactions, filters: {}, external: state.external, limit: LIMIT };
    const refined = refinedRecently(searchHash(JSON.stringify({ profile: state.profile, prefs: state.prefs })));
    // Con los mismos criterios que la última vez, queda lo que se vio (lastView.ts).
    const key = JSON.stringify({ body, refined });
    const last = readLast<RankedItem[]>("match:radar", key, 6 * 60 * 60_000);
    const ranking = last ? Promise.resolve(last) : post<RankOutput>("/api/match/ranking", refined ? body : { ...body, ia: false }).then((r) => (writeLast("match:radar", key, r.eligible), r.eligible));
    ranking
      .then((r) => setRanked(r))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "No pudimos traer las búsquedas de Match."));
    radarCached<{ items: TargetView[] }>("/api/radar/empresas")
      .then((r) => setTargets(r.items))
      .catch(() => setTargets([]));
    radarApi<{ settings: { weights?: { interes?: number } } }>("/api/radar/ajustes")
      .then((r) => typeof r.settings.weights?.interes === "number" && setInterest(r.settings.weights.interes))
      .catch(() => {});
  }, [state]);

  const rows: Row[] | null = useMemo(() => {
    if (!ranked || !targets) return null;
    const keys = followedKeys(targets.map((t) => t.company));
    return ranked
      .filter((item) => !isFollowed(item.company, keys))
      .map((item) => ({ item, score: radarScore(item.score, MATCH_DEFAULT_PRIORITY, interest) }))
      .sort((a, b) => b.score - a.score);
  }, [ranked, targets, interest]);

  async function follow(item: RankedItem) {
    const main = item.sources.find((s) => s.kind === "ats");
    setFollowed((f) => ({ ...f, [item.company]: "saving" }));
    try {
      await radarApi("/api/radar/empresas", {
        method: "POST",
        body: { create: { name: item.company, ...(main?.url?.startsWith("https://") ? { careersUrl: main.url } : {}) }, priority: MATCH_DEFAULT_PRIORITY },
      });
      trackRadar("radar_company_followed", { priority: MATCH_DEFAULT_PRIORITY, action: "match" });
      setFollowed((f) => ({ ...f, [item.company]: "done" }));
    } catch (e) {
      setFollowed((f) => ({ ...f, [item.company]: e instanceof Error ? e.message : "No se pudo seguir." }));
    }
  }

  async function prepare(item: RankedItem) {
    setBusy(item.id);
    setError("");
    try {
      const main = item.sources.find((s) => s.kind === "ats") ?? item.sources[0];
      const res = await fetch(`/api/match/oportunidad?id=${encodeURIComponent(item.id)}`);
      const d = (await res.json()) as { url?: string; text?: string; error?: string };
      if (!res.ok) throw new Error(d.error ?? "No pudimos abrir esta búsqueda.");
      const jobUrl = d.url || main?.applyUrl || main?.url || "";
      const clean = jobUrl.startsWith("maru:") ? "" : jobUrl;
      handoffToPostulacion({ id: item.id, jobUrl: clean, jobText: d.text ?? "", title: item.title, company: item.company, match: matchForHandoff(item) });
      upsertTracked({ id: item.id, title: item.title, company: item.company, jobUrl: clean, jobText: d.text ?? "" });
      router.push("/postulacion#empezar");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos abrir esta búsqueda.");
      setBusy("");
    }
  }

  if (state && (!state.profile || !state.prefs)) {
    return (
      <EmptyState title="Primero armá tu Match" actions={<Link href="/match" className={btnDark}>Ir a Match</Link>}>
        Con tu CV y lo que buscás, acá aparecen las mejores búsquedas de empresas que todavía no seguís.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-4">
      <section className={`${card} flex flex-wrap items-center gap-4 p-5`}>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold">Lo mejor de Match, de empresas que todavía no seguís</h2>
          <p className="mt-1 text-sm text-muted">
            Entran como <strong className="text-ink">P3</strong> y el puntaje se calcula con esa prioridad. Si te interesa la empresa, seguila: pasa a Mis empresas y el Radar la revisa sola.
          </p>
        </div>
        {rows && (
          <p className="text-right">
            <strong className="block text-2xl">{rows.length}</strong>
            <span className="text-sm text-muted">búsquedas</span>
          </p>
        )}
      </section>

      {error && <Notice tone="error">{error}</Notice>}
      {!rows && !error && <Skeleton rows={5} />}
      {rows && rows.length === 0 && (
        <EmptyState title="Todo lo mejor de Match ya está en tus empresas" actions={<Link href="/radar/oportunidades" className={btnDark}>Ver Oportunidades</Link>}>
          Las búsquedas de las empresas que seguís están en Oportunidades.
        </EmptyState>
      )}

      {rows && rows.length > 0 && (
        <ul className="space-y-2">
          {rows.map(({ item, score }) => {
            const f = followed[item.company];
            const done = f === "done";
            const failed = f && f !== "done" && f !== "saving" ? f : "";
            const main = item.sources.find((s) => s.kind === "ats") ?? item.sources[0];
            return (
              <li key={item.id} className={`${card} flex flex-wrap items-center gap-4 p-4`}>
                <ScoreRing value={score} size="sm" />
                <Monogram name={item.company} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {main?.url ? (
                      <a href={main.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {item.title}
                      </a>
                    ) : (
                      item.title
                    )}
                  </p>
                  <p className="text-sm text-muted">
                    {[item.company, item.locations[0] || item.workplaceLabel, item.reasons[0]].filter(Boolean).join(" · ")}
                  </p>
                  {failed && <p className="mt-1 text-sm text-danger-dark">{failed}</p>}
                </div>
                <span className="flex items-center gap-1 text-xs text-muted">
                  <PriorityPill p={MATCH_DEFAULT_PRIORITY} /> {done ? "en Mis empresas" : "no la seguís"}
                </span>
                <button type="button" onClick={() => follow(item)} disabled={!!f && !failed} className={btnGhost} aria-label={done ? `Siguiendo a ${item.company}` : `Seguir a ${item.company} como P3`}>
                  {done ? "✓ Siguiendo" : f === "saving" ? "Sumando…" : "+ Seguir empresa"}
                </button>
                <button type="button" onClick={() => prepare(item)} disabled={busy === item.id} className={btnNeon}>
                  {busy === item.id ? "Abriendo…" : "Adaptar mi CV"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
