"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ExternalJob } from "@/lib/match/api-schemas";
import { handoffToPostulacion, matchForHandoff, refinedRecently, rememberRefined, searchHash } from "@/lib/match/clientStore";
import { itemProps, track } from "@/lib/match/events";
import ScoreRing, { matchLevel } from "@/components/ScoreRing";
import { FAMILY_LABEL, SENIORITY_LABEL, WORKPLACE_OPTIONS } from "@/lib/match/labels";
import { MIN_SCORE, roleTokens, type Filters, type RankedItem, type RankOutput } from "@/lib/match/ranking";
import { trackFitFromMatch } from "@/lib/odds/fit";
import { upsertTracked, type TrackInput } from "@/lib/tracker";
import type { DiscardReason, Interactions, MatchPrefs, MatchProfile, RoleFamily, Seniority, Workplace } from "@/lib/match/types";
import CompanyTile from "../busquedas/CompanyTile";
import MaruWorking, { WorkingDots } from "../maru/MaruWorking";
import { MaruHead } from "../maru/PixelMaru";
import { ErrorBanner, inputClass, post } from "../ui";
import AlertsPanel from "./AlertsPanel";
import { useRadarPriority } from "../radar/useRadarPriorities";
import { fromMatch } from "@/lib/unifiedScore";
import { readLast, writeLast } from "@/lib/lastView";
import { MultiChips } from "./fields";
import CompanyName from "@/components/busquedas/CompanyName";
import { displayCompany } from "@/lib/match/labels";

type RankingResponse = RankOutput & { ia?: { disponible: boolean; aplicada: boolean; actualizada?: string | null }; inventory: { generatedAt: string | null; open: number } };
type Tab = "elegibles" | "pendientes" | "guardadas";
const PAGE = 40;
/** Lo último que se vio en Match (lastView.ts): con los mismos criterios, al volver se muestra sin pedirlo de nuevo. */
const LAST = "match:ranking";
const LAST_MS = 6 * 60 * 60_000;
type LastView = { data: RankingResponse; tab: Tab; filters: Filters; limit: number };
const lastUi = () => readLast<Pick<LastView, "tab" | "filters" | "limit">>("match:vista", "vista", LAST_MS);

const DISCARD_REASONS: [DiscardReason, string][] = [
  ["rol", "No me interesa este rol"],
  ["seniority", "No es mi nivel"],
  ["ubicacion", "Ubicación o modalidad"],
  ["empresa", "No quiero esta empresa"],
  ["salario", "Salario"],
  ["otro", "Otro motivo"],
];

/** Suma una búsqueda del match al seguimiento (con su id del inventario, así no se duplica). */
function trackItem(item: RankedItem, extra: Partial<TrackInput> = {}) {
  const main = item.sources.find((s) => s.kind === "ats") ?? item.sources[0];
  const url = main?.applyUrl || main?.url || "";
  upsertTracked({ id: item.id, title: item.title, company: item.company, jobUrl: url.startsWith("maru:") ? "" : url, ...trackFitFromMatch(item), ...extra });
}

const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("es-AR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" }) : "");

export default function Results({
  profile,
  prefs,
  interactions,
  setInteractions,
  external,
  setExternal,
  onEditProfile,
  onEditPrefs,
}: {
  profile: MatchProfile;
  prefs: MatchPrefs;
  interactions: Interactions;
  setInteractions: (i: Interactions) => void;
  external: ExternalJob[];
  setExternal: (e: ExternalJob[]) => void;
  onEditProfile: () => void;
  onEditPrefs: () => void;
}) {
  const [data, setData] = useState<RankingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<Tab>(() => lastUi()?.tab ?? "elegibles");
  const [filters, setFilters] = useState<Filters>(() => lastUi()?.filters ?? {});
  const [showFilters, setShowFilters] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState(() => lastUi()?.limit ?? PAGE);
  const [refining, setRefining] = useState(false);
  const seq = useRef(0);
  /** La búsqueda (perfil, preferencias, filtros) que ya quedó afinada con IA. */
  const refinedKey = useRef("");

  // Primero el orden por reglas (segundos) y después el afinado con IA, que puede tardar casi un minuto.
  // Si sólo cambió guardar, descartar o "Ver más", o hay un afinado de hoy, se pide directo con IA: usa lo que ya evaluó.
  const load = useCallback(async () => {
    const n = ++seq.current;
    const key = JSON.stringify({ profile, prefs, filters, external });
    const body = { profile, prefs, interactions, filters, external, limit };
    const search = searchHash(JSON.stringify({ profile, prefs }));
    // Mismos criterios que la última vez (perfil, preferencias, filtros, guardadas y descartadas): queda lo que se vio.
    const lastKey = JSON.stringify(body);
    const last = readLast<RankingResponse>(LAST, lastKey, LAST_MS);
    if (last) {
      refinedKey.current = key;
      setData(last);
      setLoading(false);
      setRefining(false);
      setError("");
      return;
    }
    // Con un afinado de las últimas 24 horas para este perfil, el pedido con IA sólo lee lo guardado: va directo.
    const isNew = refinedKey.current !== key;
    const quick = isNew && !refinedRecently(search);
    setLoading(true);
    setRefining(false);
    setError("");
    try {
      const res = await post<RankingResponse>("/api/match/ranking", quick ? { ...body, ia: false } : body);
      if (n !== seq.current) return;
      setData(res);
      setLoading(false);
      if (isNew) track("match_ranking_visto", { resultados: res.counts.eligible, pendientes: res.counts.pending, filtros: Object.keys(filters).length });
      if (!quick || !res.ia?.disponible) writeLast(LAST, lastKey, res);
      if (!quick) {
        refinedKey.current = key;
        if (res.ia?.actualizada) rememberRefined(search, res.ia.actualizada);
        return;
      }
      if (!res.ia?.disponible) return;
      setRefining(true);
      try {
        const refined = await post<RankingResponse>("/api/match/ranking", body);
        if (n !== seq.current) return;
        setData(refined);
        writeLast(LAST, lastKey, refined);
        refinedKey.current = key;
        if (refined.ia?.actualizada) rememberRefined(search, refined.ia.actualizada);
      } catch {
        // Sin el afinado queda el orden por reglas, que ya se ve.
      } finally {
        if (n === seq.current) setRefining(false);
      }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [profile, prefs, interactions, filters, external, limit]);

  useEffect(() => {
    writeLast("match:vista", "vista", { tab, filters, limit });
  }, [tab, filters, limit]);

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const list = !data ? [] : tab === "elegibles" ? data.eligible : tab === "pendientes" ? data.pending : data.saved;

  function save(item: RankedItem) {
    const on = interactions.saved.includes(item.id);
    setInteractions({ ...interactions, saved: on ? interactions.saved.filter((x) => x !== item.id) : [...interactions.saved, item.id] });
    if (!on) {
      track("match_guardar", itemProps(item));
      trackItem(item);
    }
  }

  function discard(item: RankedItem, reason: DiscardReason) {
    setInteractions({
      saved: interactions.saved.filter((x) => x !== item.id),
      discarded: [...interactions.discarded, { id: item.id, reason, family: item.family, company: item.company, titleTokens: [...roleTokens(item.title)].slice(0, 20) }],
    });
    track("match_descartar", { ...itemProps(item), motivo: reason });
  }

  const hasActiveFilters = Object.values(filters).some((v) => (Array.isArray(v) ? v.length : v));

  return (
    <div className="animate-rise">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-medium uppercase tracking-[0.18em] text-brand">Tus búsquedas</p>
          <h1 className="mt-1 font-display text-3xl tracking-tight sm:text-4xl">Oportunidades para vos</h1>
          {data && (
            <p className="mt-2 text-sm text-muted">
              {data.inventory.generatedAt
                ? `Revisamos ${data.inventory.open.toLocaleString("es-AR")} búsquedas abiertas (actualizado el ${fmtDate(data.inventory.generatedAt)}).`
                : "Todavía no hay búsquedas cargadas en el inventario."}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 text-sm">
          <button type="button" onClick={onEditProfile} className="rounded-full border border-line bg-paper px-4 py-2 transition hover:border-brand hover:text-brand">
            Mi perfil
          </button>
          <button type="button" onClick={onEditPrefs} className="rounded-full border border-line bg-paper px-4 py-2 transition hover:border-brand hover:text-brand">
            Lo que busco
          </button>
        </div>
      </div>

      <p className="mt-4 text-xs leading-relaxed text-muted">
        El porcentaje estima afinidad con tu perfil y lo que buscás según los datos disponibles.
        La información faltante se indica por separado. No es una probabilidad de contratación ni una comparación con todo el mercado.
      </p>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap rounded-full bg-white p-1 text-sm ring-1 ring-black/[0.08]">
          {(
            [
              ["elegibles", `Para vos${data ? ` (${data.counts.eligible})` : ""}`],
              ["pendientes", `Por confirmar${data ? ` (${data.counts.pending})` : ""}`],
              ["guardadas", `Guardadas (${interactions.saved.length})`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} type="button" onClick={() => setTab(k)} className={`rounded-full px-4 py-2 transition ${tab === k ? "bg-ink font-medium text-white" : "text-ink/70 hover:text-ink"}`}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setShowFilters((x) => !x)} className={`rounded-full border px-4 py-2 text-sm transition ${hasActiveFilters ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-paper hover:border-brand"}`}>
          Filtros{hasActiveFilters ? " activos" : ""}
        </button>
        <button type="button" onClick={() => setShowAlerts((x) => !x)} aria-expanded={showAlerts} className={`rounded-full border px-4 py-2 text-sm transition ${showAlerts ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-paper hover:border-brand"}`}>
          🔔 Alertas por mail
        </button>
        <a href="/alertas" className="rounded-full border border-line bg-paper px-4 py-2 text-sm transition hover:border-brand hover:text-brand">
          Todas mis alertas
        </a>
        <button type="button" onClick={() => setAdding(true)} className="rounded-full border border-line bg-paper px-4 py-2 text-sm transition hover:border-brand hover:text-brand">
          + Agregar una búsqueda
        </button>
      </div>

      {tab === "pendientes" && (
        <p className="mt-4 rounded-2xl bg-honey/15 px-4 py-3 text-sm leading-relaxed text-ink">
          Estas búsquedas pueden servirte, pero el aviso no deja claro si contratan a personas que viven en Argentina (o falta otro dato importante). Confirmalo antes de postularte.
        </p>
      )}

      {showFilters && <FilterPanel filters={filters} setFilters={setFilters} />}
      {showAlerts && <AlertsPanel profile={profile} prefs={prefs} interactions={interactions} filters={filters} />}
      {adding && <AddExternal onClose={() => setAdding(false)} onAdd={(job) => setExternal([job, ...external])} />}

      <div className="mt-6">
        <ErrorBanner message={error} />
        {error && (
          <button type="button" onClick={load} className="mb-6 text-sm text-brand-dark underline underline-offset-4">
            Reintentar
          </button>
        )}
        {loading && !data && (
          <MaruWorking
            title="Buscando oportunidades para vos"
            steps={["Leyendo las búsquedas abiertas", "Comparando cada aviso con tu experiencia", "Revisando requisitos, nivel y modalidad", "Ordenando las que más encajan"]}
          />
        )}
        {refining && data && (
          <p className="mb-4 flex items-start gap-3 rounded-2xl bg-brand-soft px-4 py-3 text-sm leading-relaxed text-ink">
            <MaruHead size={22} className="mt-0.5 shrink-0" />
            <span>
              <strong className="font-semibold">
                Maru está afinando el orden con IA
                <WorkingDots />
              </strong>{" "}
              <span className="text-muted">Puede tardar hasta un minuto. Mientras tanto podés mirar las búsquedas; el orden y los porcentajes aparecen cuando termina.</span>
            </span>
          </p>
        )}
        {!refining && data?.ia?.actualizada && tab !== "guardadas" && (
          <p className="mb-4 text-xs leading-relaxed text-muted">
            Orden afinado con IA el {fmtDateTime(data.ia.actualizada)}. Se vuelve a afinar una vez por día, o antes si cambiás tu perfil o lo que buscás.
          </p>
        )}
        {data && !data.inventory.generatedAt && tab !== "guardadas" && !external.length && <EmptyInventory />}
        {data && (data.inventory.generatedAt || external.length > 0 || tab === "guardadas") && list.length === 0 && !loading && (
          <EmptyResults tab={tab} hasFilters={hasActiveFilters} pending={data.counts.pending} onShowPending={() => setTab("pendientes")} onClearFilters={() => setFilters({})} />
        )}
        <div className={`space-y-4 transition ${loading && data ? "opacity-60" : ""}`}>
          {list.map((item, i) => (
            <JobCard
              key={item.id}
              item={item}
              position={i + 1}
              saved={interactions.saved.includes(item.id)}
              onSave={() => save(item)}
              onDiscard={(r) => discard(item, r)}
              onRemoveExternal={item.external ? () => setExternal(external.filter((e) => e.id !== item.id)) : undefined}
              external={external.find((e) => e.id === item.id)}
              preliminary={refining}
            />
          ))}
        </div>
        {data && tab !== "guardadas" && list.length >= limit && (tab === "elegibles" ? data.counts.eligible : data.counts.pending) > list.length && (
          <div className="mt-6 text-center">
            <button
              type="button"
              onClick={() => setLimit((l) => l + PAGE)}
              disabled={loading}
              className="press rounded-full bg-ink px-6 py-3 text-sm font-semibold text-white hover:bg-black disabled:opacity-60"
            >
              {loading ? "Buscando…" : "Ver más búsquedas"}
            </button>
            <p className="mt-2 text-xs text-muted">
              Viendo {list.length} de {(tab === "elegibles" ? data.counts.eligible : data.counts.pending).toLocaleString("es-AR")}
            </p>
          </div>
        )}
        {data && tab !== "guardadas" && data.counts.lowMatch > 0 && list.length >= (tab === "elegibles" ? data.counts.eligible : data.counts.pending) && (
          <p className="mt-6 text-center text-sm text-muted">
            Hay {data.counts.lowMatch.toLocaleString("es-AR")} búsquedas más que coinciden menos del {MIN_SCORE}% con tu perfil y lo que buscás. Para verlas, filtrá por área o sumá roles en “Lo que busco”.
          </p>
        )}
        {data && tab === "elegibles" && data.eligible.length > 0 && data.eligible.length < 5 && (
          <p className="mt-6 text-center text-sm text-muted">
            Encontramos pocas coincidencias. Probá sumar roles, quitar alguna condición indispensable o mirar las búsquedas por confirmar.
          </p>
        )}
      </div>
    </div>
  );
}

/* ---------- tarjeta ---------- */

function JobCard({
  item,
  position,
  saved,
  onSave,
  onDiscard,
  onRemoveExternal,
  external,
  preliminary = false,
}: {
  item: RankedItem;
  position: number;
  saved: boolean;
  onSave: () => void;
  onDiscard: (r: DiscardReason) => void;
  onRemoveExternal?: () => void;
  external?: ExternalJob;
  /** Orden por reglas mientras la IA afina: sin porcentaje ni botón de postular, para no decidir con un orden que puede cambiar. */
  preliminary?: boolean;
}) {
  const router = useRouter();
  const [discarding, setDiscarding] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [err, setErr] = useState("");
  const main = item.sources.find((s) => s.kind === "ats") ?? item.sources[0];
  const required = item.sources.filter((s) => s.required);
  const radar = useRadarPriority(item.company);
  // Puntaje único (unifiedScore.ts): el mismo número que en Radar y Alertas.
  const unified = fromMatch(item, radar);
  const level = matchLevel(unified.score);

  async function prepare() {
    setErr("");
    setPreparing(true);
    try {
      let jobUrl = main?.applyUrl || main?.url || "";
      let jobText = external?.text ?? "";
      if (!item.external) {
        const res = await fetch(`/api/match/oportunidad?id=${encodeURIComponent(item.id)}`);
        const d = (await res.json()) as { url?: string; text?: string; error?: string };
        if (!res.ok) throw new Error(d.error ?? "No pudimos abrir esta búsqueda.");
        jobUrl = d.url || jobUrl;
        jobText = d.text ?? "";
      }
      handoffToPostulacion({ id: item.id, jobUrl: jobUrl.startsWith("maru:") ? "" : jobUrl, jobText, title: item.title, company: item.company, match: matchForHandoff(item) });
      trackItem(item, { jobUrl: jobUrl.startsWith("maru:") ? "" : jobUrl, jobText });
      track("match_preparar_postulacion", { ...itemProps(item), posicion: position, fuente: main?.kind ?? "" });
      router.push("/postulacion#empezar");
    } catch (e) {
      setErr((e as Error).message);
      setPreparing(false);
    }
  }

  return (
    <article aria-busy={preliminary || undefined} className={`flex overflow-hidden rounded-2xl bg-white transition duration-200 hover:shadow-[var(--shadow-card)] ${preliminary ? "opacity-60" : ""}`}>
      <div className="min-w-0 flex-1 p-4 sm:p-5">
        <div className="flex gap-4">
          <CompanyTile name={displayCompany(item.company)} logo={item.logo} size={60} />
          <div className="min-w-0">
            <p className="flex flex-wrap gap-1.5 text-[11px] font-medium">
              {item.seniority && <span className="rounded-md bg-neon/10 px-1.5 py-1">{SENIORITY_LABEL[item.seniority]}</span>}
              <span className="rounded-md bg-[rgba(20,200,240,0.1)] px-1.5 py-1">{FAMILY_LABEL[item.family]}</span>
              {radar !== undefined && (
                <a href="/radar/oportunidades" className="rounded-md bg-neon px-1.5 py-1 font-semibold text-ink" title="Seguís esta empresa en tu Radar laboral.">
                  En tu Radar{radar ? ` · ${radar}` : ""}
                </a>
              )}
              {item.hidden && <span className="rounded-md bg-brand-soft px-1.5 py-1 text-brand-dark" title="La leímos del sitio de empleos de la empresa, no de un portal.">Directo de la empresa</span>}
              {item.external && <span className="rounded-md bg-sage-soft px-1.5 py-1 text-sage">Agregada por vos · privada</span>}
              {item.status === "cerrada" && <span className="rounded-md bg-danger-soft px-1.5 py-1 text-danger-dark">Ya no figura en la fuente</span>}
            </p>
            <h3 className="mt-1.5 text-lg font-semibold leading-snug sm:text-xl">{item.title}</h3>
            <p className="text-[15px]">
              <CompanyName name={item.company} />
              <span className="text-ink/50">
                {" / "}
                {[item.locations.slice(0, 2).join(" · ") || null, item.workplace !== "desconocido" ? item.workplaceLabel : "Modalidad no informada"].filter(Boolean).join(" · ")}
              </span>
            </p>
          </div>
          {/* En celular el puntaje va arriba a la derecha (anillo chico); en compu, en el panel negro. */}
          <div className="ml-auto flex shrink-0 flex-col items-center gap-1 self-start text-center sm:hidden">
            {preliminary ? (
              <Calculating />
            ) : (
              <>
                <ScoreRing value={unified.score} size="sm" />
                <p className="text-[10px] font-bold uppercase leading-tight">{level.label}</p>
                <p className="max-w-20 text-[10px] leading-tight text-muted">Info. {item.confidence === "alta" ? "amplia" : item.confidence === "media" ? "parcial" : "escasa"}</p>
              </>
            )}
          </div>
        </div>
        <hr className="my-3 border-black/[0.07]" />

        {item.reasons.length > 0 && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-sage">Por qué te la mostramos</p>
            <ul className="mt-1.5 space-y-1 text-sm leading-relaxed">
              {item.reasons.map((r) => (
                <li key={r}>✓ {r}</li>
              ))}
            </ul>
          </div>
        )}
        {(item.gaps.length > 0 || item.pending.length > 0) && (
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {item.gaps.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-danger">Brechas</p>
                <ul className="mt-1.5 space-y-1 text-sm leading-relaxed text-muted">
                  {item.gaps.map((g) => (
                    <li key={g}>• {g}</li>
                  ))}
                </ul>
              </div>
            )}
            {item.pending.length > 0 && (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-honey">Para confirmar</p>
                <ul className="mt-1.5 space-y-1 text-sm leading-relaxed text-muted">
                  {item.pending.map((g) => (
                    <li key={g}>• {g}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <hr className="my-3 border-black/[0.07]" />
        <dl className="grid gap-x-6 gap-y-1 text-[13px] sm:grid-cols-2">
          <div className="flex gap-2">
            <dt className="text-muted">Salario:</dt>
            <dd>{item.salary ?? "No informado"}</dd>
          </div>
          {item.publishedAt || item.postedLabel ? (
            <div className="flex gap-2">
              <dt className="text-muted">Publicada:</dt>
              <dd>{item.publishedAt ? fmtDate(item.publishedAt) : item.postedLabel}</dd>
            </div>
          ) : (
            <div className="flex gap-2" title="La fuente no informa cuándo se publicó.">
              <dt className="text-muted">Vista por primera vez:</dt>
              <dd>{fmtDate(item.firstSeenAt)}</dd>
            </div>
          )}
          <div className="flex gap-2">
            <dt className="text-muted">{item.reviewedLabel}:</dt>
            <dd>{fmtDate(item.reviewedAt)}</dd>
          </div>
        </dl>

        {err && <p className="mt-3 text-sm text-brand-dark">{err}</p>}

        <hr className="my-3 border-black/[0.07]" />
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onRemoveExternal ? (
            <button type="button" onClick={onRemoveExternal} className="mr-auto px-2 py-2 text-sm text-muted hover:text-brand-dark">
              Quitar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setDiscarding((x) => !x)}
              aria-label="Descartar"
              title="Descartar"
              aria-expanded={discarding}
              className="grid h-11 w-11 place-items-center rounded-full bg-[#f5f6f7] hover:bg-black/[0.08]"
            >
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                <circle cx="12" cy="12" r="8" />
                <path d="m6.5 6.5 11 11" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onSave}
            aria-pressed={saved}
            aria-label={saved ? "Guardada" : "Guardar"}
            title={saved ? "Guardada" : "Guardar"}
            className={`grid h-11 w-11 place-items-center rounded-full ${saved ? "bg-neon/20 text-brand-dark" : "bg-[#f5f6f7] hover:bg-black/[0.08]"}`}
          >
            <svg viewBox="0 0 24 24" width="18" height="18" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" aria-hidden>
              <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
            </svg>
          </button>
          <button type="button" onClick={prepare} disabled={preparing || preliminary} className="press order-last min-h-11 w-full rounded-full bg-neon px-5 py-2.5 text-sm font-bold text-ink hover:bg-neon/80 disabled:opacity-60 sm:w-auto">
            {preparing ? "Abriendo…" : preliminary ? "Esperá el afinado de Maru" : "Postulación personalizada"}
          </button>
          {main && main.kind !== "usuario" && (
            <a
              href={(required[0] ?? main).url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              onClick={() => {
                track("match_ver_busqueda", { ...itemProps(item), fuente: (required[0] ?? main).kind });
                trackItem(item);
              }}
              className="inline-flex min-h-11 items-center px-2 text-sm text-ink/70 underline underline-offset-4 hover:text-ink"
            >
              Ver aviso original ↗
            </a>
          )}
          {external?.url && (
            <a href={external.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-11 items-center px-2 text-sm text-ink/70 underline underline-offset-4 hover:text-ink">
              Ver aviso original ↗
            </a>
          )}
        </div>
        {discarding && (
          <div className="mt-3 rounded-2xl bg-[#f5f6f7] p-4">
            <p className="text-sm font-medium">¿Por qué la descartás? Lo usamos para ordenar mejor.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {DISCARD_REASONS.map(([r, label]) => (
                <button key={r} type="button" onClick={() => onDiscard(r)} className="rounded-full bg-white px-3 py-1.5 text-sm ring-1 ring-line transition hover:ring-ink">
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Afinidad y calidad de la información se muestran por separado. */}
      <div
        className="m-1 hidden w-[164px] shrink-0 flex-col items-center justify-center rounded-xl bg-[linear-gradient(180deg,#000_0%,#2c3a3a_100%)] px-3 py-5 text-center text-white sm:flex"
        title="70 % encaje con tu perfil y 30 % lo que buscás (la prioridad de la empresa en tu Radar y tus preferencias). No es una probabilidad de contratación."
      >
        {preliminary ? (
          <Calculating dark />
        ) : (
          <>
            <ScoreRing value={unified.score} size="dark" />
            <p className="mt-3 text-sm font-semibold uppercase">{level.label}</p>
            <p className="mt-3 w-full border-t border-white/20 pt-3 text-[11px] leading-relaxed text-white/80">
              Perfil {unified.fit} · Lo que buscás {unified.want}
              <br />
              Información {item.confidence === "alta" ? "amplia" : item.confidence === "media" ? "parcial" : "escasa"}
            </p>
          </>
        )}
      </div>
    </article>
  );
}

/** En lugar del porcentaje mientras la IA afina el orden. */
function Calculating({ dark = false }: { dark?: boolean }) {
  return (
    <p className={`flex flex-col items-center gap-1 text-[11px] font-semibold uppercase leading-tight ${dark ? "text-white/80" : "max-w-20 text-muted"}`}>
      <span className={`grid h-12 w-12 place-items-center rounded-full border-2 border-dashed font-mono text-base ${dark ? "border-white/40" : "border-line"}`}>
        <WorkingDots />
      </span>
      Calculando
    </p>
  );
}

/* ---------- filtros ---------- */

function FilterPanel({ filters, setFilters }: { filters: Filters; setFilters: (f: Filters) => void }) {
  const families = useMemo(() => (Object.entries(FAMILY_LABEL) as [RoleFamily, string][]).filter(([k]) => k !== "otros"), []);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setFilters({ ...filters, [k]: v });
  return (
    <div className="mt-4 space-y-4 rounded-[24px] bg-white p-6 shadow-[var(--shadow-soft)]">
      <div>
        <p className="mb-2 text-sm font-medium">Área</p>
        <MultiChips value={filters.families ?? []} onChange={(v) => set("families", v)} options={families} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium">Modalidad</p>
          <MultiChips value={filters.workplaces ?? []} onChange={(v) => set("workplaces", v as Workplace[])} options={WORKPLACE_OPTIONS} />
        </div>
        <div>
          <p className="mb-2 text-sm font-medium">Seniority</p>
          <MultiChips value={filters.seniorities ?? []} onChange={(v) => set("seniorities", v)} options={Object.entries(SENIORITY_LABEL) as [Seniority, string][]} />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="text-sm">
          <span className="mb-2 block font-medium">Ubicación</span>
          <input value={filters.location ?? ""} onChange={(e) => set("location", e.target.value || undefined)} className={inputClass} placeholder="Ej.: Córdoba" />
        </label>
        <label className="text-sm">
          <span className="mb-2 block font-medium">Idioma</span>
          <select value={filters.language ?? ""} onChange={(e) => set("language", (e.target.value || undefined) as Filters["language"])} className={inputClass}>
            <option value="">Todos</option>
            <option value="sin_ingles">Sin requisito de inglés</option>
            <option value="con_ingles">Piden inglés</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-2 block font-medium">Publicadas</span>
          <select value={filters.maxAgeDays ?? ""} onChange={(e) => set("maxAgeDays", e.target.value ? Number(e.target.value) : undefined)} className={inputClass}>
            <option value="">Cualquier fecha</option>
            <option value="7">Última semana</option>
            <option value="30">Último mes</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!filters.salaryPublished} onChange={(e) => set("salaryPublished", e.target.checked || undefined)} className="h-4 w-4 accent-[var(--color-brand)]" />
        Sólo con salario publicado
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!filters.salaryUsd} onChange={(e) => set("salaryUsd", e.target.checked || undefined)} className="h-4 w-4 accent-[var(--color-brand)]" />
        Sólo con salario en dólares
      </label>
    </div>
  );
}

/* ---------- agregar búsqueda externa ---------- */

function AddExternal({ onClose, onAdd }: { onClose: () => void; onAdd: (j: ExternalJob) => void }) {
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [needsText, setNeedsText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    setError("");
    setBusy(true);
    try {
      const res = await post<{ job: { title: string; company: string; url: string; text: string; location: string } | null; acceptedText?: boolean }>("/api/match/externa", {
        url: url.trim() || undefined,
        text: needsText ? text : undefined,
      });
      const job = res.job;
      onAdd({
        id: `u-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
        title: job?.title || title.trim() || "Búsqueda agregada",
        company: job?.company || company.trim(),
        url: job?.url || url.trim(),
        text: job?.text || text.trim(),
        location: job?.location || "",
        addedAt: new Date().toISOString(),
      });
      track("match_busqueda_externa", { fuente: job ? "ats" : "texto" });
      onClose();
    } catch (e) {
      const err = e as Error & { code?: string };
      if (err.code === "NEEDS_TEXT") setNeedsText(true);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-4 space-y-3 rounded-3xl border border-brand/40 bg-paper p-5">
      <p className="font-medium">Agregar una búsqueda que encontraste</p>
      <p className="text-sm text-muted">Queda privada, sólo en tu navegador. Si el link es de Greenhouse, Lever o Ashby la leemos sola; si no, pegá la descripción.</p>
      <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" className={inputClass} aria-label="Link de la búsqueda" />
      {needsText ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Puesto" className={inputClass} aria-label="Puesto" />
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Empresa" className={inputClass} aria-label="Empresa" />
          </div>
          <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Pegá la descripción completa de la búsqueda." className={`${inputClass} text-sm`} />
        </>
      ) : (
        <button type="button" onClick={() => setNeedsText(true)} className="text-sm text-muted underline underline-offset-4 hover:text-brand">
          No tengo link: pegar la descripción
        </button>
      )}
      {error && <p className="text-sm text-danger-dark">{error}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={submit}
          disabled={busy || (!url.trim() && text.trim().length < 200)}
          className="rounded-full bg-brand px-5 py-2 text-sm font-medium text-paper transition hover:bg-brand-dark disabled:bg-muted/40"
        >
          {busy ? "Leyendo…" : "Agregar"}
        </button>
        <button type="button" onClick={onClose} className="px-3 py-2 text-sm text-muted hover:text-ink">
          Cancelar
        </button>
      </div>
    </div>
  );
}

/* ---------- estados ---------- */

function EmptyInventory() {
  return (
    <div className="rounded-3xl border border-line bg-paper p-8 text-center">
      <p className="font-display text-2xl">Estamos cargando las primeras búsquedas</p>
      <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-muted">
        El inventario se actualiza una vez por día desde sitios de empleo. Mientras tanto, tu perfil y lo que buscás quedan guardados en este navegador, y podés agregar una búsqueda que ya
        tengas para ver qué tan compatible es.
      </p>
    </div>
  );
}

function EmptyResults({ tab, hasFilters, pending, onShowPending, onClearFilters }: { tab: Tab; hasFilters: boolean; pending: number; onShowPending: () => void; onClearFilters: () => void }) {
  return (
    <div className="rounded-3xl border border-line bg-paper p-8 text-center">
      <p className="font-display text-2xl">{tab === "guardadas" ? "Todavía no guardaste búsquedas" : "No encontramos coincidencias con estas condiciones"}</p>
      {tab !== "guardadas" && (
        <div className="mt-4 flex flex-wrap justify-center gap-2 text-sm">
          {hasFilters && (
            <button type="button" onClick={onClearFilters} className="rounded-full border border-line px-4 py-2 hover:border-brand">
              Quitar filtros
            </button>
          )}
          {tab === "elegibles" && pending > 0 && (
            <button type="button" onClick={onShowPending} className="rounded-full border border-line px-4 py-2 hover:border-brand">
              Ver {pending} por confirmar
            </button>
          )}
        </div>
      )}
    </div>
  );
}
