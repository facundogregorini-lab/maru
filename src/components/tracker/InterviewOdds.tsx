"use client";

import { useId, useState } from "react";
import { BENCHMARK_SOURCES, ODDS_MODEL } from "@/lib/odds/config";
import { oddsView, type ClosedReason, type OddsView } from "@/lib/odds/card";
import type { FitHint } from "@/lib/odds/backfill";
import type { ActionGain } from "@/lib/odds/model";
import { setClosedReason, setReferral, type TrackItem } from "@/lib/tracker";

/**
 * Probabilidad estimada de una primera entrevista, dentro de la tarjeta del Seguimiento. Un módulo chico: la
 * estimación, el potencial si se completan las acciones recomendadas, una barra y lo que suma el próximo paso.
 * La cuenta está en src/lib/odds (determinística y versionada, sin IA).
 */

export const DISCLOSURE = "Estimación orientativa basada en tu encaje profesional, las acciones completadas y benchmarks de recruiting. No garantiza una entrevista.";

const nf = new Intl.NumberFormat("es-AR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 0,046 → «4,6%». Debajo de 0,1 % no se muestran decimales engañosos. */
export const pct = (p: number) => (p < 0.001 ? "<0,1%" : `${nf.format(p * 100)}%`);
export const pts = (pp: number) => `+${nf.format(Math.max(0, pp))} puntos`;
const factor = (n: number) => `×${String(n).replace(".", ",")}`;
const num = (n: number) => String(n).replace(".", ",");

const ACTION_TEXT: Record<"cv" | "contacto", string> = {
  cv: "con tu CV a medida",
  contacto: "si contactás a quien decide",
};

/** Encaje persona-aviso, debajo de la empresa. Sin encaje medido no se muestra nada. */
export function FitLine({ it }: { it: TrackItem }) {
  const s = it.fit?.score;
  if (typeof s !== "number" || !Number.isFinite(s)) return null;
  return (
    <p className="mt-0.5 flex items-center gap-1 text-[11px] text-ink/60" title="Encaje de tu experiencia con el aviso, según Match">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-neon-deep" aria-hidden />
      <span>
        Encaje con tu perfil: <span className="font-medium text-ink/80 tabular-nums">{Math.round(s)}</span>
        <span className="sr-only"> de 100</span>
      </span>
    </p>
  );
}

type NextContact = { name: string; stage: "enviada" | "mensaje" };

function nextText(next: ActionGain | null, remaining: ActionGain[], who?: NextContact): string | null {
  if (!next) return null;
  if (next.action === "postular") {
    const after = remaining.find((r) => r.action === "contacto");
    return after?.gainPp ? `Siguiente: postularte. Después, ${pts(after.gainPp)} ${ACTION_TEXT.contacto}.` : "Siguiente: postularte. La estimación cuenta desde el envío.";
  }
  if (next.gainPp === null) return null;
  if (next.action === "contacto" && who) return `${pts(next.gainPp)} si ${who.stage === "enviada" ? "le mandás la invitación a" : "le escribís un mensaje a"} ${who.name}`;
  return `${pts(next.gainPp)} ${ACTION_TEXT[next.action]}`;
}

/** Sin acciones pendientes: qué decir según lo que pasó. */
function doneText(view: Extract<OddsView, { kind: "estimacion" }>): string {
  if (view.referral) return "Tenés un referido confirmado: ya cuenta en la estimación.";
  if (view.awaitingReplies) return "Les escribiste a todos. Ahora sube con cada respuesta.";
  return "Completaste las acciones recomendadas.";
}

/** El número que cambia aparece con un fundido corto (nada si la persona pidió menos movimiento). */
const Value = ({ children, className = "" }: { children: string; className?: string }) => (
  <span key={children} className={`inline-block animate-[odds-in_320ms_ease-out] tabular-nums motion-reduce:animate-none ${className}`}>
    {children}
  </span>
);

const HINT_TEXT: Record<FitHint, string> = {
  midiendo: "Midiendo tu encaje con este aviso…",
  sin_perfil: "No la encontramos en tu Radar y falta tu perfil de Match para medir tu encaje con este aviso.",
  no_esta: "No encontramos esta búsqueda en Match ni en tu Radar, así que no hay cómo medir tu encaje con el aviso.",
};

export default function InterviewOdds({ it, hint }: { it: TrackItem; hint?: FitHint }) {
  const view = oddsView(it);
  const [open, setOpen] = useState(false);
  const panelId = useId();

  if (view.kind === "entrevista" || view.kind === "oferta")
    return (
      <p role="status" className="mt-2 flex items-center gap-2 rounded-lg bg-neon/15 px-2.5 py-1.5 text-[11px] font-medium">
        <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-neon text-[8px] font-bold ring-1 ring-neon-deep" aria-hidden>
          ✓
        </span>
        {view.kind === "entrevista" ? "Conseguiste la entrevista" : "Llegó una oferta"}
      </p>
    );

  if (view.kind === "cerrada") return <Closed it={it} reason={view.reason} />;

  const info = (
    <button
      type="button"
      onClick={() => setOpen((o) => !o)}
      aria-expanded={open}
      aria-controls={panelId}
      aria-label="Cómo se calcula la probabilidad de entrevista"
      className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-ink/50 ring-1 ring-ink/20 outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-ink"
    >
      i
    </button>
  );

  return (
    <section aria-label="Probabilidad estimada de entrevista" className="mt-2 rounded-lg bg-[#f5f6f7] px-2.5 py-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-medium text-ink/60">
          Prob. de entrevista{view.kind === "estimacion" && view.conditional ? <span className="font-normal"> · si te postulás</span> : null}
        </h4>
        {info}
      </div>
      <Body view={view} hint={hint} />
      {open && <Method id={panelId} it={it} view={view} />}
    </section>
  );
}

function Body({ view, hint }: { view: OddsView; hint?: FitHint }) {
  if (view.kind === "sin_estimacion")
    return (
      <p className="mt-0.5 leading-snug text-ink/60" aria-live="polite">
        {hint === "midiendo" ? (
          HINT_TEXT.midiendo
        ) : (
          <>
            <span className="font-semibold text-ink/80">Sin estimar.</span> {hint ? HINT_TEXT[hint] : "Falta medir tu encaje con este aviso: guardala desde Match o el Radar."}
            {hint === "sin_perfil" && (
              <>
                {" "}
                <a href="/match#empezar" className="font-medium underline underline-offset-2 hover:text-ink">
                  Ir a Match
                </a>
              </>
            )}
          </>
        )}
      </p>
    );
  if (view.kind === "suprimida")
    return (
      <p className="mt-0.5 leading-snug text-[#8a5200]">
        <span className="font-semibold">Sin estimación: hay un requisito excluyente que no cumplís.</span>
        {view.note ? <span className="line-clamp-2"> {view.note}</span> : null}
      </p>
    );
  if (view.kind !== "estimacion") return null;
  const { current, achievable, next, remaining } = view.plan;
  const ratio = achievable > 0 ? Math.min(1, current / achievable) : 1;
  const done = remaining.length === 0;
  const line = nextText(next, remaining, view.nextContact) ?? (done ? doneText(view) : null);
  return (
    <>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2">
        <span className="text-[15px] font-semibold leading-tight">
          ~<Value>{pct(current)}</Value>
        </span>
        {!done && (
          <span className="text-ink/60">
            Potencial: <Value className="font-medium text-ink/80">{pct(achievable)}</Value>
          </span>
        )}
      </p>
      <div
        role="progressbar"
        aria-label="Estimación actual sobre el potencial"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(ratio * 100)}
        aria-valuetext={done ? `${pct(current)}: ya completaste las acciones recomendadas` : `${pct(current)} de un potencial de ${pct(achievable)} (${Math.round(ratio * 100)}% del potencial)`}
        className="mt-1.5 h-1 overflow-hidden rounded-full bg-black/10"
      >
        <div className="h-full rounded-full bg-neon-deep transition-[width] duration-500 ease-out motion-reduce:transition-none" style={{ width: `${ratio * 100}%` }} />
      </div>
      {line && <p className="mt-1.5 font-medium leading-snug">{line}</p>}
      <Eligibility view={view} />
    </>
  );
}

function Eligibility({ view }: { view: Extract<OddsView, { kind: "estimacion" }> }) {
  if (view.eligibility === "elegible") return null;
  if (view.eligibility === "desconocida") return <p className="mt-1 leading-snug text-ink/50">Elegibilidad sin confirmar: revisá el aviso.</p>;
  const title = view.eligibility === "requisito_incumplido" ? "Requisito excluyente que no se ve cumplido" : "Elegibilidad por confirmar";
  return (
    <p className="mt-1 leading-snug text-[#8a5200]">
      <span aria-hidden>⚠ </span>
      <span className="font-semibold">{title}.</span>
      {view.note ? <span className="line-clamp-2"> {view.note}</span> : null}
    </p>
  );
}

/** Cómo se calcula y sus límites; además, el referido confirmado (se marca acá para no sumar botones a la tarjeta). */
function Method({ id, it, view }: { id: string; it: TrackItem; view: OddsView }) {
  const c = ODDS_MODEL;
  const est = view.kind === "estimacion" ? view : null;
  const elig = est && est.eligibility !== "elegible" && est.eligibility !== "no_elegible" ? c.eligibilityFactors[est.eligibility] : null;
  const canRefer = it.status === "guardada" || it.status === "postulada";
  return (
    <div id={id} className="mt-2 space-y-2 border-t border-black/10 pt-2 leading-snug text-ink/70">
      <p className="text-ink/80">{DISCLOSURE}</p>
      <div>
        <p className="font-semibold text-ink/80">Cómo se calcula</p>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-4">
          <li>
            Base: {pct(c.baselineProbability)} de llegar a una primera entrevista postulando sin contacto, con un encaje de {c.referenceFit}.
          </li>
          <li>
            {est ? `Tu encaje con el aviso es ${Math.round(est.fit)}. ` : ""}Cada {c.fitDoublingInterval} puntos arriba de {c.referenceFit} duplican las chances; abajo, las reducen.
          </li>
          <li>CV a medida que Maru generó para esta vacante: {factor(c.cvOddsMultiplier)} en las chances.</li>
          {c.outreach ? (
            <li>
              Contacto: cada responsable suma según su rol (decide {num(c.outreach.roleWeights.decide)} · recluta {num(c.outreach.roleWeights.recluta)} · puede
              referirte {num(c.outreach.roleWeights.refiere)}) y hasta dónde llegaste (invitación {num(c.outreach.stageWeights.enviada)} · mensaje{" "}
              {num(c.outreach.stageWeights.mensaje)} · respondió {num(c.outreach.stageWeights.respondio)}). Cada uno nuevo suma un poco menos; con todos va
              hasta {factor(c.outreach.maxOddsMultiplier)}
              {est ? `, y hoy está en ${factor(Math.round(est.outreachFactor * 100) / 100)}` : ""}. Un referido confirmado: {factor(c.referralOddsMultiplier)}, en
              lugar del contacto.
            </li>
          ) : (
            <li>
              Contacto confirmado con quien recluta o decide: {factor(c.outreachOddsMultiplier)}. Un referido confirmado: {factor(c.referralOddsMultiplier)}, en lugar del
              contacto.
            </li>
          )}
          {elig !== null && <li>Elegibilidad sin confirmar o con un requisito en duda: {factor(elig)}.</li>}
          <li>Postularte es la condición para que la estimación valga: no suma por sí sola. El potencial supone un mensaje a cada responsable; que respondan lo supera.</li>
        </ul>
        <p className="mt-1 text-ink/50">Las chances se multiplican como odds y después se pasan a porcentaje. Los «puntos» son puntos porcentuales.</p>
      </div>
      {est?.cvManual && <p>Marcaste el CV a mano: no cambia la estimación, porque sólo cuenta el que Maru generó para esta vacante.</p>}
      <div>
        <p className="font-semibold text-ink/80">Límites</p>
        <p className="mt-0.5">
          Los coeficientes son hipótesis iniciales de Maru, no efectos medidos. Las fuentes miden contrataciones, respuestas o embudos en otros mercados, y casi todas
          muestran asociaciones, no causas. Maru no conoce la probabilidad real de cada empresa. Modelo {c.version}.
        </p>
      </div>
      {canRefer && (
        <label className="flex items-start gap-2 rounded-md bg-white px-2 py-1.5">
          <input type="checkbox" checked={!!it.referral} onChange={(e) => setReferral(it.id, e.target.checked)} className="mt-0.5 accent-[#00d795]" />
          <span>
            <span className="font-medium text-ink">Alguien de la empresa me refirió</span>
            <span className="block text-ink/50">Marcalo cuando te lo confirmen. Mandar un mensaje no es un referido.</span>
          </span>
        </label>
      )}
      <details>
        <summary className="cursor-pointer font-medium text-ink/80 outline-none focus-visible:ring-2 focus-visible:ring-ink">Fuentes</summary>
        <ul className="mt-1 space-y-1">
          {BENCHMARK_SOURCES.map((s) => (
            <li key={s.id}>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2 hover:text-ink">
                {s.title}
              </a>
              <span className="text-ink/50">
                {" "}
                · mide {s.outcome === "contratacion" ? "contrataciones" : s.outcome === "embudo" ? "el embudo" : "respuestas o entrevistas"}, {s.evidence}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

const CLOSED: { id: ClosedReason; label: string }[] = [
  { id: "rechazada", label: "Me rechazaron" },
  { id: "retirada", label: "La retiré" },
  { id: "cerrada", label: "Se cerró la búsqueda" },
];

/** Descartada: sin estimación. Se puede anotar por qué, para separar un rechazo de una postulación retirada. */
function Closed({ it, reason }: { it: TrackItem; reason?: ClosedReason }) {
  return (
    <div className="mt-2 rounded-lg bg-[#f5f6f7] px-2.5 py-2 text-[11px]">
      <p className="font-medium text-ink/60">Postulación cerrada · ¿qué pasó?</p>
      <div role="group" aria-label="Motivo del cierre" className="mt-1 flex flex-wrap gap-1">
        {CLOSED.map((c) => (
          <button
            key={c.id}
            type="button"
            aria-pressed={reason === c.id}
            onClick={() => setClosedReason(it.id, c.id)}
            className={`rounded-full px-2 py-1 text-[10px] font-medium ring-1 ${reason === c.id ? "bg-neon ring-neon-deep" : "bg-white ring-black/15 hover:bg-black/[0.04]"}`}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
}
