"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import ScoreRing from "@/components/ScoreRing";
import { useAuth } from "@/components/auth/AuthProvider";
import { requestLogin } from "@/lib/loginRequest";
import { handoffToPostulacion, matchForHandoff, saveMatch } from "@/lib/match/clientStore";
import { roleTokens, type RankedItem } from "@/lib/match/ranking";
import { scoreBand, trackRadar } from "@/lib/radar/analytics";
import { fold } from "@/lib/radar/identity";
import { trackFitFromMatch, trackFitFromRadar } from "@/lib/odds/fit";
import { trackInputFor, trackedFor } from "@/lib/radar/tracking";
import type { Priority } from "@/lib/radar/types";
import { STATUSES, TRACKER_EVENT, listTracked, upsertTracked, type TrackItem } from "@/lib/tracker";
import { FIT_SHARE, fromMatch, fromRadar, type UnifiedScore } from "@/lib/unifiedScore";
import { radarApi, radarCached } from "./api";
import { REMOTE_LABEL } from "./bits";
import OpportunityDrawer, { type DetectedJob } from "./OpportunityDrawer";
import { useMatchRanking } from "./useMatchRanking";
import { useRadarPriorityLookup } from "./useRadarPriorities";
import { EmptyState, Monogram, Notice, Skeleton, btnDark, btnGhost, field, useToast } from "./ui";

type Data = { jobs: DetectedJob[]; triage: unknown };

/** Encaje y elegibilidad para la estimación de entrevista del Seguimiento. */
const fitOf = (r: { item?: RankedItem; job?: DetectedJob }) => (r.item ? trackFitFromMatch(r.item) : trackFitFromRadar(r.job?.match));
type Origin = "todas" | "radar" | "match";
type State = "relevantes" | "abiertas" | "guardadas" | "descartadas";
type Filters = { q: string; priority: "" | Priority; remote: boolean; min: number; state: State; sort: "puntaje" | "novedad" };
const DEFAULT: Filters = { q: "", priority: "", remote: false, min: 0, state: "relevantes", sort: "puntaje" };

type Row = {
  key: string;
  origin: "radar" | "match";
  title: string;
  company: string;
  place: string;
  priority: Priority | null;
  s: UnifiedScore | null;
  isNew: boolean;
  seenAt: string;
  why: string;
  gap: string;
  url: string;
  remote: boolean;
  job?: DetectedJob;
  item?: RankedItem;
};

const LAST_VISIT = "maru:radar:ultima-visita";
const VIEW_KEY = "maru:radar:oportunidades:vista";
const PAGE = 60;
const n = (x: number) => x.toLocaleString("es-AR");
const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      // sin almacenamiento
    }
  },
};

/**
 * Radar › Oportunidades unificadas (pedido del dueño, 03/12/2026): Mis empresas y Match en una sola lista, con el mismo
 * formato y el mismo puntaje (unifiedScore.ts). El origen es una etiqueta y un filtro; los avisos quedan en Alertas.
 * Una búsqueda de una empresa que seguís aparece una sola vez: en Mis empresas, con tu prioridad.
 */
export default function UnifiedOpportunities() {
  const { email } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const { state: match, ranked, error: matchError } = useMatchRanking();
  const prioOf = useRadarPriorityLookup();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [since, setSince] = useState<string | null>(null);
  const [origin, setOrigin] = useState<Origin>("todas");
  const [f, setF] = useState<Filters>(DEFAULT);
  const [onlyNew, setOnlyNew] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [openKey, setOpenKey] = useState("");
  const [drawer, setDrawer] = useState<DetectedJob | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [tracker, setTracker] = useState<TrackItem[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState("");
  const [evaluating, setEvaluating] = useState(false);
  const [evalMsg, setEvalMsg] = useState("");

  const load = useCallback(async () => {
    try {
      setData(await radarCached<Data>("/api/radar/oportunidades"));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos cargar las oportunidades.");
    }
  }, []);

  useEffect(() => {
    if (!email) return;
    setSince(store.get(LAST_VISIT));
    void load().then(() => store.set(LAST_VISIT, new Date().toISOString()));
  }, [email, load]);

  // Origen y filtros quedan como los dejaste (y /radar/match llega con ?origen=match).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("origen");
    try {
      const v = JSON.parse(sessionStorage.getItem(VIEW_KEY) ?? "null") as { origin?: Origin; f?: Filters } | null;
      if (v?.f) setF({ ...DEFAULT, ...v.f });
      if (v?.origin) setOrigin(v.origin);
    } catch {
      // sin vista guardada
    }
    if (q === "match" || q === "radar" || q === "todas") setOrigin(q);
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({ origin, f }));
    } catch {
      // sin almacenamiento
    }
    setLimit(PAGE);
  }, [origin, f]);

  useEffect(() => {
    const read = () => setTracker(listTracked());
    read();
    window.addEventListener(TRACKER_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(TRACKER_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);

  const trackedOf = useCallback((r: { url: string; title: string; company: string }) => trackedFor(tracker, { url: r.url, title: r.title, companyName: r.company }), [tracker]);
  const fresh = useCallback((at: string) => !since || at > since, [since]);

  const radarRows: Row[] = useMemo(
    () =>
      (data?.jobs ?? []).map((j) => {
        const m = j.match;
        return {
          key: `r:${j.id}`,
          origin: "radar",
          title: j.title,
          company: j.companyName,
          place: [j.location, REMOTE_LABEL[j.remoteType]].filter(Boolean).join(" · ") || "Ubicación sin dato",
          priority: j.priority,
          s: m ? fromRadar(m, j.priority) : null,
          isNew: fresh(j.firstSeenAt),
          seenAt: j.publishedAt ?? j.firstSeenAt,
          why: m?.mainReason ?? "",
          gap: m?.mainBarrier ?? "",
          url: j.url,
          remote: j.remoteType === "remoto",
          job: j,
        };
      }),
    [data, fresh],
  );

  const matchRows: Row[] = useMemo(() => {
    if (!ranked || !prioOf) return [];
    return ranked
      .filter((i) => prioOf(i.company) === undefined)
      .map((i) => {
        const main = i.sources.find((s) => s.kind === "ats") ?? i.sources[0];
        return {
          key: `m:${i.id}`,
          origin: "match",
          title: i.title,
          company: i.company,
          place: [i.locations[0], i.workplace !== "desconocido" ? i.workplaceLabel : ""].filter(Boolean).join(" · ") || "Ubicación sin dato",
          priority: null,
          s: fromMatch(i, undefined),
          isNew: fresh(i.firstSeenAt),
          seenAt: i.publishedAt ?? i.firstSeenAt,
          why: i.reasons[0] ?? "",
          gap: i.gaps[0] ?? i.pending[0] ?? "",
          url: main?.url ?? "",
          remote: i.workplace === "remoto",
          item: i,
        };
      });
  }, [ranked, prioOf, fresh]);

  /** Lo que pasa el estado elegido (relevantes, guardadas…), antes del origen y del resto de los filtros. */
  const inState = useCallback(
    (r: Row) => {
      if (hidden.has(r.key)) return f.state === "descartadas";
      const tracked = !!trackedOf(r);
      if (r.job) {
        const m = r.job.match;
        const dismissed = m?.disposition === "dismissed";
        if (f.state === "descartadas") return dismissed;
        if (dismissed) return false;
        if (f.state === "guardadas") return tracked;
        if (f.state === "abiertas") return true;
        return (!r.job.triage || r.job.triage.tier === "relevante") && m?.eligibility !== "blocked" && !m?.rejected;
      }
      if (f.state === "descartadas") return false;
      if (f.state === "guardadas") return tracked;
      return true;
    },
    [f.state, hidden, trackedOf],
  );

  const base = useMemo(() => [...radarRows, ...matchRows].filter(inState), [radarRows, matchRows, inState]);
  const shown = useMemo(() => {
    const q = fold(f.q);
    const list = base.filter(
      (r) =>
        (origin === "todas" || r.origin === origin) &&
        (!onlyNew || r.isNew) &&
        (!f.priority || (r.origin === "match" ? f.priority === "P3" : r.priority === f.priority)) &&
        (!f.remote || r.remote) &&
        (!f.min || (r.s?.score ?? -1) >= f.min) &&
        (!q || fold(`${r.title} ${r.company} ${r.place}`).includes(q)),
    );
    if (f.sort === "novedad") list.sort((a, b) => b.seenAt.localeCompare(a.seenAt));
    else list.sort((a, b) => (b.s?.score ?? -1) - (a.s?.score ?? -1));
    return list;
  }, [base, origin, onlyNew, f]);

  const count = (o: Origin) => base.filter((r) => o === "todas" || r.origin === o).length;
  const newCount = base.filter((r) => r.isNew && (origin === "todas" || r.origin === origin)).length;
  const unevaluated = radarRows.filter((r) => !r.s && inState(r)).length;

  function save(r: Row) {
    const existed = !!trackedOf(r);
    const t = upsertTracked({ ...trackInputFor({ url: r.url, title: r.title, companyName: r.company }), ...fitOf(r) });
    if (r.job) {
      const props = { company_id: r.job.companyId, job_id: r.job.id, priority: r.job.priority ?? "sin", score_band: scoreBand(r.s?.score) };
      trackRadar("radar_opportunity_saved", props);
      if (t && !existed) trackRadar("radar_application_created", { ...props, status: t.status });
    }
    if (t) toast.show(t.status === "guardada" ? "Guardada en Seguimiento" : `Ya está en Seguimiento (${STATUSES.find((s) => s.id === t.status)?.one})`);
  }

  async function dismiss(r: Row) {
    const undo = f.state === "descartadas";
    if (r.job) {
      try {
        await radarApi("/api/radar/oportunidades/descartar", { method: "POST", body: { companyId: r.job.companyId, jobId: r.job.id, undo } });
        if (!undo) trackRadar("radar_opportunity_dismissed", { company_id: r.job.companyId, job_id: r.job.id, score_band: scoreBand(r.s?.score) });
        await load();
      } catch (e) {
        return toast.show(e instanceof Error ? e.message : "No se pudo.", "error");
      }
    } else if (r.item && match) {
      // Match: queda entre tus descartadas de Match y la próxima búsqueda ya no la trae.
      const i = r.item;
      saveMatch({
        ...match,
        interactions: {
          saved: match.interactions.saved.filter((x) => x !== i.id),
          discarded: [...match.interactions.discarded, { id: i.id, reason: "otro", family: i.family, company: i.company, titleTokens: [...roleTokens(i.title)].slice(0, 20) }],
        },
      });
    }
    setHidden((h) => {
      const next = new Set(h);
      if (undo) next.delete(r.key);
      else next.add(r.key);
      return next;
    });
    setOpenKey("");
    toast.show(undo ? "Vuelve a aparecer en la lista" : "Descartada: deja de mostrarse");
  }

  async function prepare(r: Row) {
    setBusy(r.key);
    try {
      let jobUrl = r.url;
      let jobText = "";
      if (r.item) {
        const res = await fetch(`/api/match/oportunidad?id=${encodeURIComponent(r.item.id)}`);
        const d = (await res.json()) as { url?: string; text?: string; error?: string };
        if (!res.ok) throw new Error(d.error ?? "No pudimos abrir esta búsqueda.");
        const main = r.item.sources.find((s) => s.kind === "ats") ?? r.item.sources[0];
        jobUrl = d.url || main?.applyUrl || main?.url || "";
        jobText = d.text ?? "";
      }
      const clean = jobUrl.startsWith("https://") || jobUrl.startsWith("http://") ? jobUrl : "";
      const id = r.item?.id ?? r.job?.id ?? r.key;
      handoffToPostulacion({ id, jobUrl: clean, jobText, title: r.title, company: r.company, ...(r.item ? { match: matchForHandoff(r.item) } : {}) });
      upsertTracked({ id, title: r.title, company: r.company, jobUrl: clean, jobText, ...fitOf(r) });
      router.push("/postulacion#empezar");
    } catch (e) {
      toast.show(e instanceof Error ? e.message : "No pudimos abrir esta búsqueda.", "error");
      setBusy("");
    }
  }

  async function evaluate() {
    setEvaluating(true);
    setEvalMsg("");
    try {
      const { result: r } = await radarApi<{ result: { ia: number; pendingIa: number; failed: number } }>("/api/radar/oportunidades/evaluar", { method: "POST" });
      setEvalMsg(`Listo: ${n(r.ia)} evaluadas${r.pendingIa ? `, ${n(r.pendingIa)} quedan para la próxima` : ""}${r.failed ? `, ${n(r.failed)} no se pudieron evaluar` : ""}.`);
      await load();
    } catch (e) {
      const code = (e as { code?: string }).code;
      setEvalMsg(code === "NO_PROFILE" ? "Para evaluar, cargá tu CV en Match y volvé." : e instanceof Error ? e.message : "No se pudo evaluar.");
    } finally {
      setEvaluating(false);
    }
  }

  if (email === undefined) return <Skeleton />;
  if (email === null)
    return <EmptyState title="Ingresá para ver tus oportunidades" actions={<button type="button" className={btnDark} onClick={() => void requestLogin("usar Radar laboral")}>Ingresar con Google</button>} />;
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!data) return <Skeleton />;

  const matchLoading = !!match?.profile && !!match.prefs && !ranked && !matchError;
  const chip = (on: boolean) => `min-h-10 rounded-full px-4 text-sm font-semibold ring-1 ${on ? "bg-ink text-white ring-ink" : "bg-white ring-black/[0.08] hover:ring-black/30"}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Origen" className="flex flex-wrap gap-2">
          {(
            [
              ["todas", "Todas"],
              ["radar", "Mis empresas"],
              ["match", "Match"],
            ] as [Origin, string][]
          ).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={origin === id} onClick={() => setOrigin(id)} className={chip(origin === id)}>
              {label} <span className="font-medium opacity-65">{n(count(id))}</span>
            </button>
          ))}
        </div>
        <span className="mx-1 hidden h-6 w-px bg-black/15 sm:block" aria-hidden />
        <button type="button" aria-pressed={onlyNew} onClick={() => setOnlyNew((v) => !v)} className={chip(onlyNew)}>
          Nuevas <span className={`ml-1 rounded-lg px-1.5 text-xs ${onlyNew ? "bg-white/20" : "bg-neon"}`}>{n(newCount)}</span>
        </button>
        <button type="button" aria-expanded={showFilters} onClick={() => setShowFilters((v) => !v)} className={chip(showFilters)}>
          Filtros
        </button>
        <label className="ml-auto flex items-center gap-1 text-sm text-muted">
          Ordenadas por
          <select aria-label="Ordenar por" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value as Filters["sort"] })} className="rounded-lg bg-transparent font-semibold text-ink">
            <option value="puntaje">puntaje</option>
            <option value="novedad">novedad</option>
          </select>
        </label>
      </div>

      {showFilters && (
        <div className="grid gap-2 rounded-2xl bg-white p-4 ring-1 ring-black/[0.06] sm:grid-cols-2 lg:grid-cols-5">
          <input type="search" aria-label="Buscar puesto o empresa" placeholder="Buscar puesto o empresa…" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} className={`${field} lg:col-span-2`} />
          <select aria-label="Estado" value={f.state} onChange={(e) => setF({ ...f, state: e.target.value as State })} className={field}>
            <option value="relevantes">Relevantes para vos</option>
            <option value="abiertas">Todas las abiertas</option>
            <option value="guardadas">Guardadas</option>
            <option value="descartadas">Descartadas</option>
          </select>
          <select aria-label="Prioridad de la empresa" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as Filters["priority"] })} className={field}>
            <option value="">Toda prioridad</option>
            <option value="P1">P1</option>
            <option value="P2">P2</option>
            <option value="P3">P3</option>
          </select>
          <select aria-label="Puntaje mínimo" value={f.min} onChange={(e) => setF({ ...f, min: Number(e.target.value) })} className={field}>
            <option value={0}>Cualquier puntaje</option>
            {[60, 70, 80, 90].map((x) => (
              <option key={x} value={x}>{x} o más</option>
            ))}
          </select>
          <label className="flex min-h-10 items-center gap-2 text-sm">
            <input type="checkbox" checked={f.remote} onChange={(e) => setF({ ...f, remote: e.target.checked })} className="h-4 w-4 accent-ink" />
            Sólo remotas
          </label>
          {unevaluated > 0 && (
            <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
              <button type="button" className={btnGhost} disabled={evaluating} onClick={() => void evaluate()}>
                {evaluating ? "Evaluando…" : `Evaluar ${n(unevaluated)} sin puntaje`}
              </button>
              {evalMsg && <span role="status" className="text-sm text-muted">{evalMsg}</span>}
            </div>
          )}
        </div>
      )}

      {matchError && origin !== "radar" && <Notice tone="error">{matchError}</Notice>}
      {match && (!match.profile || !match.prefs) && origin !== "radar" && (
        <p className="rounded-2xl bg-white p-4 text-sm ring-1 ring-black/[0.06]">
          Para sumar las búsquedas de Match, <Link href="/match" className="font-semibold underline">armá tu Match</Link>.
        </p>
      )}

      <ul className="space-y-2.5" aria-live="polite">
        {shown.slice(0, limit).map((r) => (
          <OpportunityRow
            key={r.key}
            r={r}
            open={openKey === r.key}
            tracked={trackedOf(r)}
            busy={busy === r.key}
            undo={f.state === "descartadas"}
            onToggle={() => setOpenKey(openKey === r.key ? "" : r.key)}
            onSave={() => save(r)}
            onDismiss={() => void dismiss(r)}
            onPrepare={() => void prepare(r)}
            onDetail={r.job ? () => setDrawer(r.job!) : undefined}
          />
        ))}
      </ul>
      {matchLoading && origin !== "radar" && <Skeleton rows={2} />}
      {shown.length === 0 && !matchLoading && <p className="rounded-2xl bg-white px-4 py-8 text-center text-sm text-muted ring-1 ring-black/[0.06]">No hay búsquedas con estos filtros.</p>}
      {shown.length > limit && (
        <div className="text-center">
          <button type="button" className={btnGhost} onClick={() => setLimit((l) => l + PAGE)}>
            Ver más ({n(shown.length - limit)})
          </button>
        </div>
      )}

      {drawer && (
        <OpportunityDrawer
          job={drawer}
          tracked={trackedFor(tracker, { url: drawer.url, title: drawer.title, companyName: drawer.companyName })}
          onClose={() => setDrawer(null)}
          onSave={() => save(radarRows.find((x) => x.job?.id === drawer.id)!)}
          onDismiss={async () => {
            const row = radarRows.find((x) => x.job?.id === drawer.id);
            setDrawer(null);
            if (row) await dismiss(row);
          }}
        />
      )}
      {toast.node}
    </div>
  );
}

function OpportunityRow({
  r,
  open,
  tracked,
  busy,
  undo,
  onToggle,
  onSave,
  onDismiss,
  onPrepare,
  onDetail,
}: {
  r: Row;
  open: boolean;
  tracked: TrackItem | null;
  busy: boolean;
  undo: boolean;
  onToggle: () => void;
  onSave: () => void;
  onDismiss: () => void;
  onPrepare: () => void;
  onDetail?: () => void;
}) {
  const label = r.origin === "radar" ? `Mis empresas · ${r.priority ?? "sin prioridad"}` : "Match · P3";
  const tone = r.origin === "radar" ? (r.priority === "P1" ? "bg-neon" : "bg-mint") : "bg-surface";
  return (
    <li className={`rounded-2xl bg-white p-3 ring-1 sm:px-4 ${open ? "ring-neon-deep" : "ring-black/[0.06]"}`}>
      <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-4">
        <button type="button" onClick={onToggle} aria-expanded={open} aria-label={r.s ? `Puntaje ${r.s.score}: ver cómo se calcula` : "Sin puntaje todavía: ver detalle"} className="shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ink">
          {r.s ? <ScoreRing value={r.s.score} size="sm" /> : <span className="grid h-12 w-12 place-items-center rounded-full text-sm font-semibold text-muted ring-2 ring-surface">—</span>}
        </button>
        <span className="hidden sm:block">
          <Monogram name={r.company} size={40} />
        </span>
        <div className="min-w-0 flex-1 basis-40">
          <p className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onToggle} className="text-left font-semibold leading-snug hover:underline">
              {r.title}
            </button>
            {r.isNew && <span className="rounded-lg bg-neon px-1.5 py-0.5 text-[11px] font-bold">NUEVA</span>}
            {tracked && <span className="rounded-lg bg-surface px-1.5 py-0.5 text-[11px] font-semibold">En Seguimiento</span>}
          </p>
          <p className="truncate text-sm text-muted">
            {r.company} · {r.place}
          </p>
        </div>
        <span className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold ${tone}`}>{label}</span>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={onDismiss} aria-label={undo ? `Volver a mostrar ${r.title}` : `Descartar ${r.title}`} title={undo ? "Volver a mostrar" : "Descartar"} className="grid h-10 w-10 place-items-center rounded-full ring-1 ring-black/[0.12] hover:ring-black/30">
            {undo ? "↺" : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="text-muted">
                <circle cx="12" cy="12" r="9" />
                <path d="M5.6 5.6l12.8 12.8" />
              </svg>
            )}
          </button>
          <button type="button" onClick={onSave} aria-label={`Guardar ${r.title} en Seguimiento`} title="Guardar" className={`grid h-10 w-10 place-items-center rounded-full ring-1 ${tracked ? "bg-neon ring-neon" : "ring-black/[0.12] hover:ring-black/30"}`}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill={tracked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
            </svg>
          </button>
          <button type="button" onClick={onPrepare} disabled={busy} className="press h-10 whitespace-nowrap rounded-full bg-neon px-4 text-sm font-bold hover:bg-neon-deep disabled:opacity-60">
            {busy ? "Abriendo…" : "Preparar postulación"}
          </button>
        </div>
      </div>

      {open && (
        <div className="mt-3 grid gap-5 border-t border-black/[0.06] pt-3 md:grid-cols-2">
          <div className="space-y-2">
            <p className="text-xs font-bold tracking-[0.06em] text-muted">CÓMO SE CALCULA</p>
            {r.s ? (
              <>
                {(
                  [
                    ["Encaje con tu perfil", r.s.fit],
                    ["Lo que buscás", r.s.want],
                  ] as [string, number][]
                ).map(([l, v]) => (
                  <div key={l} className="flex items-center gap-3 text-sm">
                    <span className="w-40 shrink-0">{l}</span>
                    <span className="h-2 flex-1 rounded bg-surface">
                      <span className="block h-2 rounded bg-neon-deep" style={{ width: `${v}%` }} />
                    </span>
                    <strong className="w-8 text-right">{v}</strong>
                  </div>
                ))}
                <p className="text-xs text-muted">
                  {Math.round(FIT_SHARE * 100)} % perfil + {Math.round((1 - FIT_SHARE) * 100)} % lo que buscás (incluye la empresa como {r.s.priority ?? "sin prioridad"})
                </p>
              </>
            ) : (
              <p className="text-sm text-muted">Todavía no la evaluamos con tu perfil. Abrí «Filtros» y tocá «Evaluar».</p>
            )}
          </div>
          <div className="space-y-1.5 text-sm leading-relaxed">
            <p className="text-xs font-bold tracking-[0.06em] text-muted">POR QUÉ</p>
            {r.why && <p>✓ {r.why}</p>}
            {r.gap && <p className="text-[#8a5200]">• {r.gap}</p>}
            <p className="flex flex-wrap gap-3 pt-1">
              {onDetail && (
                <button type="button" onClick={onDetail} className="font-semibold underline">
                  Ver análisis completo
                </button>
              )}
              {r.url.startsWith("https://") && (
                <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                  Ver aviso ↗
                </a>
              )}
            </p>
          </div>
        </div>
      )}
    </li>
  );
}
