"use client";

import { useEffect, useState } from "react";
import type { HandoffMatch } from "@/lib/match/clientStore";
import { fitProgress, type FitQuestion } from "@/lib/fitProgress";
import type { GapQuestion, Question } from "@/lib/schemas";
import { capture } from "@/lib/tracking/posthog";
import MatchFit from "./MatchFit";
import VoiceButton from "./VoiceButton";
import { PrimaryButton } from "./ui";

type Answers = Record<string, string>;
type SetAnswers = React.Dispatch<React.SetStateAction<Answers>>;

/**
 * Paso de preguntas compartido: un resumen arriba (fortalezas / lo que falta, y el match si se llegó desde
 * una búsqueda) y el botón para seguir. Los datos faltantes del perfil y las 3-5 preguntas van en "Cerrá las
 * brechas": el encabezado y el progreso se ven siempre; las preguntas se despliegan con la flecha, y se abren
 * solas si ya hay respuestas o si `openAdvanced` (volver desde el resultado para ajustarlas).
 */
export default function Questions({
  kicker,
  title,
  summary,
  strengths,
  strengthsTitle = "Por qué encajás",
  gapsTitle = "Lo que todavía no se ve en tu CV",
  gapsList,
  emptyGaps = "¡Nada importante! Tu perfil cubre lo que piden.",
  gaps,
  gapAnswers,
  setGapAnswers,
  preguntas,
  questionsHint = "Con una línea por respuesta alcanza. No agregamos nada que no digas.",
  answers,
  setAnswers,
  onBack,
  backLabel,
  onNext,
  nextLabel,
  herramienta,
  openAdvanced = false,
  match = null,
}: {
  kicker: string;
  title: string;
  summary: string;
  strengths: string[];
  strengthsTitle?: string;
  gapsTitle?: string;
  gapsList: string[];
  emptyGaps?: string;
  gaps: GapQuestion[];
  gapAnswers: Answers;
  setGapAnswers: SetAnswers;
  /** En la postulación traen las brechas que cubren y la parte del match que mejoran. */
  preguntas: (Question & Partial<Omit<FitQuestion, "id">>)[];
  questionsHint?: string;
  answers: Answers;
  setAnswers: SetAnswers;
  onBack: () => void;
  backLabel: string;
  onNext: () => void;
  nextLabel: string;
  /** Para el evento `personalizacion_abierta`. */
  herramienta: "cv" | "postulacion";
  openAdvanced?: boolean;
  /** Match de la búsqueda de origen (sólo postulación desde el ranking). */
  match?: HandoffMatch | null;
}) {
  const answered = [...Object.values(answers), ...Object.values(gapAnswers)].some((a) => a.trim());
  const [advancedOpen, setAdvancedOpen] = useState(openAdvanced || answered);
  const total = gaps.length + preguntas.length;
  const done = [...gaps.map((g) => gapAnswers[g.id]), ...preguntas.map((q) => answers[q.id])].filter((a) => a?.trim()).length;
  const fit = fitProgress(match, gapsList, preguntas, answers);
  const [scrollTo, setScrollTo] = useState<string | null>(null);
  // «Pregunta 3 ↓»: abre la sección y baja hasta la pregunta cuando ya está en pantalla.
  useEffect(() => {
    if (!scrollTo || !advancedOpen) return;
    document.getElementById(`pregunta-${scrollTo}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    document.getElementById(`respuesta-${scrollTo}`)?.focus({ preventScroll: true });
    setScrollTo(null);
  }, [scrollTo, advancedOpen]);
  function goToQuestion(id: string) {
    if (!advancedOpen) capture("personalizacion_abierta", { herramienta });
    setAdvancedOpen(true);
    setScrollTo(id);
  }
  function toggleAdvanced() {
    // Sólo cuenta la apertura de la persona (no la automática cuando ya había respuestas).
    if (!advancedOpen) capture("personalizacion_abierta", { herramienta });
    setAdvancedOpen(!advancedOpen);
  }
  const input =
    "mt-3 w-full rounded-xl border border-line bg-paper px-4 py-2.5 outline-none transition placeholder:text-muted/60 focus:border-brand focus:ring-4 focus:ring-brand-soft";
  return (
    <div className="animate-rise space-y-8">
      <section className="rounded-[2rem] bg-sand p-6 sm:p-10">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium uppercase tracking-[0.18em] text-brand">{kicker}</p>
            <h1 className="mt-2 font-display text-3xl tracking-tight sm:text-4xl">{title}</h1>
            <p className="mt-3 max-w-3xl leading-relaxed text-muted">{summary}</p>
          </div>
          {match && <MatchFit match={match} progress={fit.match} />}
        </div>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl bg-paper p-5">
            <h3 className="text-sm font-semibold text-sage">{strengthsTitle}</h3>
            <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
              {strengths.map((f, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-sage">●</span>
                  {f}
                </li>
              ))}
            </ul>
          </div>
          <div className="rounded-2xl bg-paper p-5">
            <h3 className="text-sm font-semibold text-brand-dark">{gapsTitle}</h3>
            <ul className="mt-2 space-y-1.5 text-sm leading-relaxed">
              {gapsList.length ? (
                gapsList.map((b, i) => {
                  const g = fit.brechas[i];
                  return (
                    <li key={i} className="flex items-start justify-between gap-3">
                      <span className={`flex gap-2 ${g.estado === "cubierta" ? "text-muted" : ""}`}>
                        <span aria-hidden className={g.estado === "cubierta" ? "font-bold text-forest" : g.estado === "declarada" ? "font-bold text-[#8a5300]" : "text-brand"}>
                          {g.estado === "cubierta" ? "✓" : g.estado === "declarada" ? "!" : "○"}
                        </span>
                        {b}
                      </span>
                      {g.estado === "pendiente" && g.preguntaId && (
                        <button
                          type="button"
                          onClick={() => goToQuestion(g.preguntaId!)}
                          className="shrink-0 rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-dark transition hover:bg-brand-light"
                        >
                          Pregunta {g.pregunta} ↓
                        </button>
                      )}
                      {g.estado === "cubierta" && <span className="shrink-0 rounded-full bg-forest px-2.5 py-0.5 text-xs font-semibold text-paper">Cubierta</span>}
                      {g.estado === "declarada" && <span className="shrink-0 rounded-full bg-surface px-2.5 py-0.5 text-xs font-semibold">Declarada</span>}
                    </li>
                  );
                })
              ) : (
                <li className="text-muted">{emptyGaps}</li>
              )}
            </ul>
          </div>
        </div>
      </section>

      <div className="flex flex-col-reverse items-center justify-center gap-3 sm:flex-row">
        <button type="button" onClick={onBack} className="px-5 py-3 text-sm text-muted hover:text-ink">
          {backLabel}
        </button>
        <PrimaryButton onClick={onNext}>{nextLabel}</PrimaryButton>
      </div>

      {/* El encabezado se ve siempre; las preguntas se despliegan con la flecha para que el camino corto siga siendo un clic. */}
      {total > 0 && (
        <section className="rounded-[24px] bg-surface p-5 sm:p-8">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-display text-2xl tracking-tight sm:text-[28px]">Cerrá las brechas</h2>
                <span className="rounded-full bg-neon px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-ink">Recomendado</span>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-ink/70">
                Cada pregunta apunta a algo de «{gapsTitle}». Sin respuestas, {herramienta === "postulacion" ? "tu postulación" : "tu CV"} muestra sólo lo que falta. Con una línea alcanza.
              </p>
            </div>
            <div className="w-full shrink-0 sm:w-64">
              <p className="text-sm font-semibold">
                {done} de {total} respondidas
              </p>
              <div className="mt-2 flex gap-1" aria-hidden>
                {Array.from({ length: total }, (_, i) => (
                  <span key={i} className={`h-2 flex-1 rounded-full ${i < done ? "bg-forest" : "bg-ink/15"}`} />
                ))}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={toggleAdvanced}
            aria-expanded={advancedOpen}
            aria-controls="cerrar-brechas"
            className="mt-6 flex w-full items-center justify-between gap-4 rounded-2xl bg-paper px-5 py-4 text-left font-semibold transition hover:ring-2 hover:ring-brand-light"
          >
            <span>{advancedOpen ? "Ocultar las preguntas" : total === 1 ? "Ver la pregunta" : `Ver las ${total} preguntas`}</span>
            <span aria-hidden className={`grid h-9 w-9 shrink-0 place-items-center rounded-full bg-ink text-paper transition ${advancedOpen ? "rotate-180" : ""}`}>
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="m4 6 4 4 4-4" />
              </svg>
            </span>
          </button>
          {advancedOpen && (
          <div id="cerrar-brechas" className="mt-6 space-y-8">
            {gaps.length > 0 && (
              <section>
                <h3 className="font-display text-xl tracking-tight">Datos que faltan</h3>
                <p className="mt-1 text-sm text-muted">No están en tu perfil y no los vamos a inventar. Si no querés que figuren, dejalos vacíos.</p>
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {gaps.map((g) => (
                    <div key={g.id} className={`rounded-3xl border border-line bg-paper/70 p-5 ${g.contexto ? "sm:col-span-2" : ""}`}>
                      <p className="font-medium">{g.pregunta}</p>
                      {g.contexto && <blockquote className="mt-2 rounded-xl bg-sand px-3 py-2 text-sm italic text-muted">“{g.contexto}”</blockquote>}
                      <input
                        value={gapAnswers[g.id] ?? ""}
                        onChange={(e) => setGapAnswers((a) => ({ ...a, [g.id]: e.target.value }))}
                        placeholder={g.placeholder}
                        className={input}
                      />
                    </div>
                  ))}
                </div>
              </section>
            )}

            <section>
              <h3 className="font-display text-xl tracking-tight">Para destacar</h3>
              <p className="mt-1 max-w-3xl text-sm text-muted">{questionsHint}</p>
              <div className="mt-5 space-y-4">
                {preguntas.map((q, idx) => {
                  const f = fit.preguntas[q.id];
                  return (
                  <div
                    key={q.id}
                    id={`pregunta-${q.id}`}
                    className={`scroll-mt-24 rounded-3xl border bg-paper/70 p-5 sm:p-6 ${f.estado === "suma" ? "border-brand-light" : "border-line"}`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <label htmlFor={`respuesta-${q.id}`} className="font-medium">
                        <span className="mr-2 font-display text-brand">{f.estado === "suma" ? "✓" : `${idx + 1}.`}</span>
                        {q.pregunta}
                      </label>
                      {fit.match && f.puntos > 0 && (
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            f.estado === "suma" ? "bg-forest text-paper" : f.estado === "declarada" ? "bg-surface text-muted" : "bg-brand-soft text-brand-dark"
                          }`}
                        >
                          {f.estado === "declarada" ? "No suma" : `+${f.puntos} en ${f.parte}`}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-muted">{q.por_que}</p>
                    {q.opciones_sugeridas.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {q.opciones_sugeridas.map((o) => (
                          <button
                            key={o}
                            type="button"
                            onClick={() => setAnswers((a) => ({ ...a, [q.id]: o }))}
                            className={`rounded-full border px-3 py-1.5 text-sm transition ${
                              answers[q.id] === o ? "border-brand bg-brand-soft text-brand-dark" : "border-line bg-paper hover:border-brand"
                            }`}
                          >
                            {o}
                          </button>
                        ))}
                      </div>
                    )}
                    <input id={`respuesta-${q.id}`} value={answers[q.id] ?? ""} onChange={(e) => setAnswers((a) => ({ ...a, [q.id]: e.target.value }))} placeholder="Tu respuesta…" className={input} />
                    {f.estado === "declarada" && (
                      <p className="mt-3 rounded-xl bg-surface px-3 py-2 text-sm text-ink/80">Lo dejamos dicho tal cual en tu postulación. No suma al match.</p>
                    )}
                    <div className="mt-2">
                      <VoiceButton compact onText={(t) => setAnswers((a) => ({ ...a, [q.id]: a[q.id] ? `${a[q.id].trimEnd()} ${t}` : t }))} />
                    </div>
                  </div>
                  );
                })}
              </div>
            </section>
            <div className="flex justify-center">
              <PrimaryButton onClick={onNext}>{nextLabel}</PrimaryButton>
            </div>
          </div>
          )}
        </section>
      )}
    </div>
  );
}
