"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import ScoreRing from "@/components/ScoreRing";
import { useAuth } from "@/components/auth/AuthProvider";
import MatchAlertsPanel from "@/components/match/AlertsPanel";
import RadarAlertsPanel from "@/components/radar/AlertsPanel";
import RadarAlertSettings from "@/components/radar/RadarAlertSettings";
import { useMatchRanking } from "@/components/radar/useMatchRanking";
import { useRadarPriority, useRadarPriorityLookup } from "@/components/radar/useRadarPriorities";
import { useRadarVisible } from "@/components/radar/useRadarVisible";
import { requestLogin } from "@/lib/loginRequest";
import type { RankedItem } from "@/lib/match/ranking";
import { newSince } from "@/lib/alertsHub";
import { fromMatch } from "@/lib/unifiedScore";

const SEEN_KEY = "maru:alertas:visto:v1";
const MIN_SCORE = 80;

type Filter = "todas" | "match" | "radar";

function readSeen(): string | null {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

/**
 * Alertas (pedido del dueño, 03/12/2026): un solo lugar para lo nuevo de Match y del Radar, y qué te avisamos y cuándo.
 * La bandeja muestra lo nuevo de Match desde la última visita (con 80 o más) y los avisos del Radar; a la derecha, las
 * reglas de los dos. Las alertas por mail de Match siguen siendo del plan de Maru.
 */
export default function AlertsHub() {
  const { email } = useAuth();
  const radar = useRadarVisible();
  const { state, ranked, error } = useMatchRanking();
  const [filter, setFilter] = useState<Filter>("todas");
  const [since, setSince] = useState<string | null | undefined>(undefined);

  // La visita anterior marca qué es nuevo; esta visita queda anotada para la próxima (una sola vez por montaje).
  const marked = useRef(false);
  useEffect(() => {
    if (marked.current) return;
    marked.current = true;
    setSince(readSeen());
    try {
      localStorage.setItem(SEEN_KEY, new Date().toISOString());
    } catch {
      // sin almacenamiento: todo lo de la última semana cuenta como nuevo
    }
  }, []);

  const prioOf = useRadarPriorityLookup();
  // Con el puntaje único (unifiedScore.ts), el mismo número que en Match y en el Radar.
  const fresh = useMemo(
    () => (ranked && prioOf && since !== undefined ? newSince(ranked.map((i) => ({ ...i, score: fromMatch(i, prioOf(i.company)).score })), since, MIN_SCORE) : null),
    [ranked, prioOf, since],
  );
  const hasMatch = !!state?.profile && !!state.prefs;

  if (email === null)
    return (
      <div className="rounded-2xl bg-white p-8 text-center ring-1 ring-black/[0.06]">
        <h2 className="text-lg font-bold">Ingresá para ver tus alertas</h2>
        <p className="mt-1 text-sm text-muted">Las alertas se guardan en tu cuenta.</p>
        <button type="button" onClick={() => void requestLogin("ver tus alertas")} className="press mt-4 h-11 rounded-full bg-ink px-6 text-sm font-semibold text-white">
          Ingresar con Google
        </button>
      </div>
    );

  return (
    <div className="mx-auto w-full max-w-6xl space-y-5">
      <div>
        <p className="text-sm font-medium uppercase tracking-[0.18em] text-brand">Alertas</p>
        <h1 className="mt-1 font-display text-3xl tracking-tight sm:text-4xl">Búsquedas nuevas para vos</h1>
        <p className="mt-2 text-sm text-muted">Lo nuevo de Match y de tu Radar en un solo lugar. Nunca te avisamos dos veces de la misma búsqueda.</p>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
        <section className="space-y-3 rounded-2xl bg-white p-5 ring-1 ring-black/[0.06]" aria-labelledby="bandeja">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="bandeja" className="mr-auto text-lg font-bold">
              Nuevas desde tu última visita
            </h2>
            {(["todas", "match", ...(radar ? ["radar"] : [])] as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className={`min-h-9 rounded-full px-3 text-sm font-semibold ring-1 ${filter === f ? "bg-ink text-white ring-ink" : "bg-white ring-black/[0.1] hover:ring-black/30"}`}
              >
                {f === "todas" ? "Todas" : f === "match" ? "Match" : "Radar"}
              </button>
            ))}
          </div>

          {filter !== "radar" && (
            <div className="space-y-2">
              {!hasMatch && state && (
                <p className="rounded-xl bg-surface p-4 text-sm">
                  Para ver lo nuevo de Match, primero <Link href="/match" className="font-semibold underline">armá tu Match</Link> con tu CV y lo que buscás.
                </p>
              )}
              {error && <p className="rounded-xl bg-danger-soft p-3 text-sm text-danger-dark">{error}</p>}
              {hasMatch && !fresh && !error && <p className="text-sm text-muted">Buscando lo nuevo de Match…</p>}
              {fresh && fresh.length === 0 && <p className="rounded-xl bg-surface p-4 text-sm text-muted">No hay búsquedas nuevas de Match con {MIN_SCORE} o más desde tu última visita.</p>}
              {fresh && fresh.length > 0 && (
                <ul className="space-y-2">
                  {fresh.slice(0, 15).map((item) => (
                    <FreshRow key={item.id} item={item} />
                  ))}
                </ul>
              )}
            </div>
          )}
          {radar && filter !== "match" && <RadarAlertsPanel />}
          <p className="pt-1 text-xs text-muted">
            También quedan en <Link href="/match" className="underline">Match</Link>
            {radar && (
              <>
                {" "}y en <Link href="/radar/oportunidades" className="underline">Radar › Oportunidades</Link>
              </>
            )}
            .
          </p>
        </section>

        <div className="space-y-5">
          <section className="rounded-2xl bg-white p-5 ring-1 ring-black/[0.06]" aria-labelledby="alertas-match">
            <h2 id="alertas-match" className="text-lg font-bold">Match: el resto del mercado</h2>
            <p className="mt-1 text-sm text-muted">Las búsquedas nuevas de todo el catálogo de Match. Las de empresas que no seguís se puntúan como P3 en el Radar.</p>
            <div className="mt-3">
              {hasMatch && state?.profile && state.prefs ? (
                <MatchAlertsPanel profile={state.profile} prefs={state.prefs} interactions={state.interactions} />
              ) : (
                <Link href="/match" className="press inline-flex h-11 items-center rounded-full bg-ink px-5 text-sm font-semibold text-white">
                  Armar mi Match
                </Link>
              )}
            </div>
          </section>
          {radar && email && <RadarAlertSettings email={email} />}
          {radar && (
            <p className="text-xs text-muted">
              Cada cuánto se revisa cada empresa, dónde podés trabajar y los pesos del puntaje siguen en{" "}
              <Link href="/radar/automatizacion" className="underline">
                Radar › Automatización
              </Link>
              .
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function FreshRow({ item }: { item: RankedItem }) {
  const prio = useRadarPriority(item.company);
  const main = item.sources.find((s) => s.kind === "ats") ?? item.sources[0];
  return (
    <li className="flex items-center gap-3 rounded-xl bg-[#f2fcf6] p-3">
      <ScoreRing value={item.score} size="sm" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{item.title}</p>
        <p className="text-sm text-muted">{[item.company, item.locations[0] || item.workplaceLabel].filter(Boolean).join(" · ")}</p>
      </div>
      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${prio !== undefined ? "bg-neon" : "bg-mint"}`}>{prio !== undefined ? `Radar · ${prio ?? "sin prioridad"}` : "Match · P3"}</span>
      {main?.url && (
        <a href={main.url} target="_blank" rel="noopener noreferrer" className="press shrink-0 rounded-full bg-neon px-3 py-1.5 text-sm font-bold">
          Ver ↗
        </a>
      )}
    </li>
  );
}
