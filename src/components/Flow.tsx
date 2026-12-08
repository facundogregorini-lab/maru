"use client";

import { jobInputIssue } from "@/lib/inputValidation";
import { useEffect, useRef, useState } from "react";
import { buildCvDoc } from "@/lib/cv";
import { applyGapAnswers, findGaps } from "@/lib/gaps";
import { takeHandoff, type Handoff, type HandoffMatch } from "@/lib/match/clientStore";
import { saveProfile } from "@/lib/profileStore";
import type { InformeV2 } from "@/lib/cv2/servidor";
import { contextFromAnalysis, type Analysis, type CvDoc, type GapQuestion, type Generation, type Profile } from "@/lib/schemas";
import { load, remove, save } from "@/lib/storage";
import { savePostulacion } from "@/lib/postulaciones";
import { trackFitFromHandoff } from "@/lib/odds/fit";
import { normalizeUrl, upsertTracked } from "@/lib/tracker";
import CopyButton from "./CopyButton";
import CvEditor from "./cv/CvEditor";
import DiagnosticoV2, { ResumenV2 } from "./cv/InformeV2";
import CvSourceField, { useCvInput } from "./CvSourceField";
import Questions from "./Questions";
import ScoreRing from "./ScoreRing";
import { ProductHero, ProductMore, ToolHeading } from "./product/ProductLanding";
import { entryHeading, useInAppEntry } from "./product/useInAppEntry";
import { ErrorBanner, Loading, PrimaryButton, StepCard, post } from "./ui";
import VoiceButton from "./VoiceButton";
import NextSteps from "./tracker/NextSteps";

type Stage = "inicio" | "analizando" | "preguntas" | "generando" | "resultado";
const SESSION_KEY = "maru:sesion:v2";

const GUIDE = [
  "¿Por qué te parece una buena vacante?",
  "¿Por qué sentís que sos un buen fit para el rol?",
  "¿Qué te encanta del desafío y de la empresa?",
];

const LOADING_ANALYZE = [
  "Leyendo tu perfil con atención…",
  "Leyendo la vacante…",
  "Buscando lo que el ATS va a filtrar…",
  "Cruzando tu experiencia con lo que piden…",
  "Pensando qué preguntarte…",
];
const LOADING_GENERATE = [
  "Cruzando cada requisito con tu experiencia…",
  "Escribiendo tu CV para este rol…",
  "Chequeando que cada cifra salga de tu experiencia…",
  "Revisándolo como un ATS, una recruiter y quien contrata…",
  "Aplicando las mejoras que tu experiencia respalda…",
  "Preparando cada respuesta del formulario…",
];

/** Lo que guardamos para no perder nada si se recarga la página. */
type Session = {
  jobUrl: string;
  jobText: string;
  feedback: string;
  analysis: Analysis;
  profile: Profile;
  gaps: GapQuestion[];
  answers: Record<string, string>;
  gapAnswers: Record<string, string>;
  generation: Generation | null;
  doc: CvDoc | null;
  /** Match de la búsqueda de origen, si se llegó desde "Preparar mi postulación". */
  match?: HandoffMatch | null;
  /** Match vuelto a medir con las respuestas, al armar la postulación. */
  medido?: Medido | null;
  /** Diagnóstico del CV V2 (encaje, calidad, riesgo, matriz). */
  informe?: InformeV2 | null;
};

type Medido = { match: HandoffMatch; resumen: string };

export default function Flow() {
  // Desde otra pantalla de Maru (con la búsqueda cargada o a #empezar) se va directo al formulario.
  const entry = useInAppEntry("postulacion");
  const [stage, setStage] = useState<Stage>("inicio");
  const [error, setError] = useState("");

  const [jobUrl, setJobUrl] = useState("");
  const [jobText, setJobText] = useState("");
  const [showJobText, setShowJobText] = useState(false);
  const [feedback, setFeedback] = useState("");
  const cv = useCvInput();

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [gaps, setGaps] = useState<GapQuestion[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [gapAnswers, setGapAnswers] = useState<Record<string, string>>({});
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [doc, setDocState] = useState<CvDoc | null>(null);
  const [match, setMatch] = useState<HandoffMatch | null>(null);
  const [medido, setMedido] = useState<Medido | null>(null);
  const [informe, setInforme] = useState<InformeV2 | null>(null);

  const jobTextRef = useRef<HTMLTextAreaElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const restoredRef = useRef(false);
  const originRef = useRef<Handoff | null>(null);

  // Retomamos la última postulación si se recargó la página.
  useEffect(() => {
    // StrictMode corre el efecto dos veces: la segunda ya no encontraría el handoff y pisaría con la sesión vieja.
    if (restoredRef.current) return;
    restoredRef.current = true;
    // Viene de "Encontrá tu trabajo perfecto" → "Preparar mi postulación": arrancamos con esa búsqueda
    // y descartamos la postulación anterior para que un recargo no la traiga de vuelta.
    // Desde la extensión: /postulacion?url=<aviso> llega como una búsqueda traída de otra pantalla.
    const fromUrl = new URLSearchParams(window.location.search).get("url")?.trim() ?? "";
    const linked = /^https?:\/\//i.test(fromUrl) ? ({ jobUrl: fromUrl.slice(0, 2000), jobText: "" } as Pick<Handoff, "jobUrl" | "jobText">) : null;
    const taken = takeHandoff();
    const handoff = taken ?? linked;
    const s = load<Session>(SESSION_KEY);
    if (handoff) {
      if (taken) originRef.current = taken;
      // Si ya armaste la postulación para esta misma búsqueda (por ejemplo, "Adaptar mi CV" desde el
      // seguimiento), se retoma: no se borra el CV que ya editaste.
      const same =
        !!s?.analysis &&
        ((!!handoff.jobUrl && normalizeUrl(handoff.jobUrl) === normalizeUrl(s.jobUrl)) || (!!handoff.jobText.trim() && handoff.jobText.trim() === s.jobText.trim()));
      if (!same) {
        remove(SESSION_KEY);
        setJobUrl(handoff.jobUrl);
        setJobText(handoff.jobText);
        setShowJobText(!!handoff.jobText);
        return;
      }
    }
    if (!s?.analysis || !s.profile) return;
    setJobUrl(s.jobUrl);
    setJobText(s.jobText);
    // Sin esto, al recargar el texto pegado del aviso no se enviaba al generar.
    setShowJobText(!!s.jobText.trim());
    setFeedback(s.feedback);
    setAnalysis(s.analysis);
    setProfile(s.profile);
    setGaps(s.gaps);
    setAnswers(s.answers);
    setGapAnswers(s.gapAnswers);
    setGeneration(s.generation);
    setDocState(s.doc);
    setMatch(taken?.match ?? s.match ?? null);
    setMedido(s.medido ?? null);
    setInforme(s.informe ?? null);
    setStage(s.doc && s.generation ? "resultado" : "preguntas");
  }, []);

  useEffect(() => {
    if (!analysis || !profile) return;
    save(SESSION_KEY, { jobUrl, jobText, feedback, analysis, profile, gaps, answers, gapAnswers, generation, doc, match, medido, informe } satisfies Session);
  }, [jobUrl, jobText, feedback, analysis, profile, gaps, answers, gapAnswers, generation, doc, match, medido, informe]);

  // La postulación terminada queda en este navegador por vacante: la extensión de Chrome la usa al completar
  // ese formulario (CV personalizado, motivación y respuestas). Se actualiza al editar el CV.
  useEffect(() => {
    if (!doc || !generation || !analysis || !profile || !jobUrl.trim()) return;
    const t = window.setTimeout(async () => {
      const { cvExportHtml } = await import("@/lib/export/client");
      const { html, padY } = cvExportHtml(doc);
      savePostulacion({
        jobUrl: jobUrl.trim(),
        company: analysis.empresa,
        title: analysis.puesto,
        nombre: profile.nombre,
        motivacion: feedback.trim(),
        respuestas: generation.recomendaciones_formulario.map((r) => ({ pregunta: r.campo, respuesta: r.respuesta_sugerida })),
        // El match medido con las respuestas si está; si no, el de la búsqueda.
        ...(typeof (medido?.match.score ?? match?.score) === "number" ? { match: medido?.match.score ?? match?.score } : {}),
        // Un CV muy pesado (por ejemplo, con foto grande) no entra en el almacenamiento del navegador: va sin él.
        ...(html.length < 600_000 ? { cvHtml: html, padY } : {}),
      });
    }, 800);
    return () => window.clearTimeout(t);
  }, [doc, generation, analysis, profile, jobUrl, feedback, match, medido]);

  useEffect(() => {
    topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [stage]);

  const setDoc = (fn: (d: CvDoc) => CvDoc) => setDocState((d) => (d ? fn(d) : d));

  const missing = [jobInputIssue(jobUrl, jobText), cv.issue].filter(Boolean);
  const canAnalyze = missing.length === 0;
  const job = () => ({ jobUrl: jobUrl.trim(), jobText: showJobText ? jobText : undefined });

  async function analyze() {
    setError("");
    setStage("analizando");
    try {
      // Perfil y vacante en paralelo: la espera es la del más lento, no la suma.
      // Si reutiliza su perfil guardado, no hace falta volver a leerlo.
      const saved = cv.savedProfile;
      const [p, a] = await Promise.all([
        saved ? Promise.resolve({ profile: saved, gaps: findGaps(saved) }) : post<{ profile: Profile; gaps: GapQuestion[] }>("/api/profile", { source: cv.source }),
        post<{ analysis: Analysis }>("/api/analyze", { ...job(), feedback, source: cv.source }),
      ]);
      if (!saved) saveProfile(p.profile);
      setProfile(p.profile);
      setGaps(p.gaps);
      setAnalysis(a.analysis);
      // El match sólo vale si se analizó la misma búsqueda que llegó desde el ranking.
      const origin = originRef.current;
      const sameJob =
        !!origin &&
        ((!!origin.jobUrl && normalizeUrl(origin.jobUrl) === normalizeUrl(jobUrl)) || (!!origin.jobText.trim() && origin.jobText.trim() === jobText.trim()));
      setMatch(sameJob ? (origin.match ?? null) : null);
      setMedido(null);
      setAnswers({});
      setGapAnswers({});
      setGeneration(null);
      setInforme(null);
      setDocState(null);
      setStage("preguntas");
    } catch (e) {
      const err = e as Error & { code?: string };
      setStage("inicio");
      setError(err.message);
      if (err.code === "JOB_FETCH_FAILED") {
        setShowJobText(true);
        setTimeout(() => jobTextRef.current?.focus(), 400);
      }
      // PDF ilegible (imagen de Canva, escaneo) o muy pesado: ofrecemos pegar el texto.
      if (err.code === "CV_UNREADABLE" || err.code === "CV_INVALID" || err.code === "CV_TOO_LARGE") cv.fallbackToText();
    }
  }

  async function generate() {
    if (!analysis || !profile) return;
    setError("");
    setStage("generando");
    try {
      const completed = applyGapAnswers(profile, gaps, gapAnswers);
      const { generation: g, v2 } = await post<{ generation: Generation; v2?: InformeV2 }>("/api/generate", {
        ...job(),
        feedback,
        profile: completed,
        analysis,
        answers,
      });
      const next = buildCvDoc(completed, g, contextFromAnalysis(analysis));
      // Si ya había una foto, la conservamos al regenerar.
      if (doc?.photo) Object.assign(next, { photo: doc.photo, showPhoto: doc.showPhoto });
      setGeneration(g);
      setInforme(v2 ?? null);
      setDocState(next);
      setStage("resultado");
      // Con match de la búsqueda y alguna respuesta, se vuelve a medir (no frena el resultado; si falla, queda la estimación).
      setMedido(null);
      if (match && analysis.preguntas.some((q) => answers[q.id]?.trim())) {
        post<Medido>("/api/postulacion/match", { match, profile: completed, analysis, answers })
          .then((r) => setMedido({ match: r.match, resumen: r.resumen }))
          .catch(() => {});
      }
      // La postulación queda en el seguimiento, con el CV y las respuestas que armó.
      const origin = originRef.current?.jobUrl === jobUrl.trim() ? originRef.current : null;
      upsertTracked({
        id: origin?.id,
        title: analysis.puesto || origin?.title || "",
        company: analysis.empresa || origin?.company || "",
        jobUrl: jobUrl.trim(),
        jobText: jobText.trim() || undefined,
        artifact: ["cv", "respuestas"],
        // El encaje que midió Match para esta búsqueda (si vino de ahí). El CV nuevo no lo cambia.
        ...trackFitFromHandoff(match),
      });
    } catch (e) {
      setStage("preguntas");
      setError((e as Error).message);
    }
  }

  function restart() {
    remove(SESSION_KEY);
    // Otra vacante: no arrastrar el aviso ni la motivación de la anterior (se mezclarían en el análisis).
    setJobUrl("");
    setJobText("");
    setShowJobText(false);
    setFeedback("");
    setGaps([]);
    setError("");
    originRef.current = null;
    setMatch(null);
    setMedido(null);
    setInforme(null);
    setStage("inicio");
    setAnalysis(null);
    setProfile(null);
    setGeneration(null);
    setDocState(null);
    setAnswers({});
    setGapAnswers({});
  }

  return (
    <div ref={topRef} className="scroll-mt-24">
      <ErrorBanner message={error} />

      {stage === "inicio" && (
        <>
          {!entry.inApp && <ProductHero id="postulacion" />}
          <ToolHeading {...entryHeading(entry, "Tu postulación para")} />
          <div className="mt-10 space-y-6">
            <StepCard n={1} title="La vacante que te gustó" hint="Pegá el link de la publicación (LinkedIn, Greenhouse, Lever, Workable, la web de la empresa…).">
              <input
                type="url"
                inputMode="url"
                placeholder="https://…"
                value={jobUrl}
                onChange={(e) => setJobUrl(e.target.value)}
                className="w-full rounded-xl border border-transparent bg-white px-4 py-3 ring-1 ring-black/[0.06] text-base outline-none transition placeholder:text-muted/60 focus:ring-2 focus:ring-ink"
              />
              {showJobText ? (
                <textarea
                  ref={jobTextRef}
                  rows={7}
                  placeholder="Pegá acá el texto completo de la vacante (y, si los ves, los campos del formulario)."
                  value={jobText}
                  onChange={(e) => setJobText(e.target.value)}
                  className="mt-3 w-full rounded-xl border border-transparent bg-white px-4 py-3 ring-1 ring-black/[0.06] text-sm outline-none transition focus:ring-2 focus:ring-ink"
                />
              ) : (
                <button type="button" onClick={() => setShowJobText(true)} className="mt-2 text-sm text-muted underline decoration-line underline-offset-4 hover:text-brand">
                  ¿No tenés link? Pegá el texto de la vacante
                </button>
              )}
            </StepCard>

            <StepCard n={2} title="¿Por qué esta vacante? (opcional)" hint="Para personalizar tu presentación y tus respuestas.">
              <ul className="mb-3 grid gap-2 sm:grid-cols-3">
                {GUIDE.map((g) => (
                  <li key={g} className="rounded-xl bg-sand px-3 py-2 text-xs leading-snug text-muted">
                    {g}
                  </li>
                ))}
              </ul>
              <textarea
                rows={6}
                placeholder="Me encanta que… Creo que encajo porque… Lo que más me entusiasma es…"
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                className="w-full rounded-xl border border-transparent bg-white px-4 py-3 ring-1 ring-black/[0.06] text-base leading-relaxed outline-none transition placeholder:text-muted/60 focus:ring-2 focus:ring-ink"
              />
              <div className="mt-3">
                <VoiceButton onText={(t) => setFeedback((f) => (f ? `${f.trimEnd()} ${t}` : t))} />
              </div>
            </StepCard>

            <StepCard n={3} title="Tu experiencia" hint="La usamos tal cual: cargos, fechas y estudios se copian de tu perfil, sin inventar nada.">
              <CvSourceField input={cv} />
            </StepCard>

            <div className="flex flex-col items-center gap-3 pt-2">
              <PrimaryButton onClick={analyze} disabled={!canAnalyze}>
                Empezar
              </PrimaryButton>
              {!canAnalyze && <p className="text-xs text-muted">{missing.join(" ")}</p>}
            </div>
          </div>
          {!entry.inApp && <ProductMore id="postulacion" />}
        </>
      )}

      {stage === "analizando" && <Loading messages={LOADING_ANALYZE} expected={35} />}
      {stage === "generando" && <Loading messages={LOADING_GENERATE} expected={120} note="Puede tardar dos o tres minutos: revisamos tu CV hasta dos veces." />}

      {stage === "preguntas" && analysis && (
        <Questions
          kicker={analysis.empresa}
          title={analysis.puesto}
          summary={analysis.resumen_vacante}
          strengths={analysis.fortalezas_detectadas}
          gapsList={analysis.brechas}
          preguntas={analysis.preguntas}
          questionsHint="Con una línea por respuesta alcanza. No agregamos nada que no digas."
          match={match}
          nextLabel="Armar mi postulación"
          herramienta="postulacion"
          openAdvanced={!!doc}
          gaps={gaps}
          answers={answers}
          setAnswers={setAnswers}
          gapAnswers={gapAnswers}
          setGapAnswers={setGapAnswers}
          onBack={() => setStage(doc ? "resultado" : "inicio")}
          backLabel={doc ? "← Volver a mi CV" : "← Volver"}
          onNext={generate}
        />
      )}

      {stage === "resultado" && doc && generation && analysis && (
        <Results
          doc={doc}
          setDoc={setDoc}
          generation={generation}
          analysis={analysis}
          informe={informe}
          jobUrl={jobUrl.trim()}
          match={match}
          medido={medido}
          onRestart={restart}
          onBack={() => setStage("preguntas")}
          onPreguntas={(ps) => {
            // Las preguntas del diagnóstico se suman a las de la postulación: la respuesta pasa a ser evidencia confirmada.
            setAnalysis((a) =>
              a
                ? {
                    ...a,
                    preguntas: [
                      ...a.preguntas,
                      ...ps
                        .filter((p) => !a.preguntas.some((q) => q.id === `v2-${p.requisito}`))
                        .map((p) => ({ id: `v2-${p.requisito}`, pregunta: p.pregunta, por_que: "Puede mostrar un requisito que tu CV todavía no cuenta.", opciones_sugeridas: [], brechas: [], parte: "requisitos" as const, opciones_que_no_suman: [] })),
                    ],
                  }
                : a,
            );
            setStage("preguntas");
          }}
        />
      )}
    </div>
  );
}

/* ---------- piezas ---------- */

/** El match vuelto a medir con las respuestas, al lado del que tenía en la búsqueda. */
function MatchMedido({ inicial, medido }: { inicial: number; medido: Medido }) {
  const diff = medido.match.score - inicial;
  return (
    <div className="mt-5 flex flex-wrap items-center gap-4 rounded-3xl bg-sand p-5">
      <ScoreRing value={medido.match.score} size="md" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">
          Match con tu postulación: {medido.match.score}
          {diff > 0 && <span className="ml-2 text-sm text-brand-dark">+{diff} desde tu búsqueda ({inicial})</span>}
        </p>
        {medido.resumen && <p className="mt-1 text-sm leading-relaxed text-muted">{medido.resumen}</p>}
        <p className="mt-1 text-xs text-muted">Medido de nuevo con tus respuestas. No es la probabilidad de que te llamen.</p>
      </div>
    </div>
  );
}

function Results({
  doc,
  setDoc,
  generation,
  analysis,
  informe,
  jobUrl,
  match,
  medido,
  onRestart,
  onBack,
  onPreguntas,
}: {
  doc: CvDoc;
  setDoc: (fn: (d: CvDoc) => CvDoc) => void;
  generation: Generation;
  analysis: Analysis;
  informe: InformeV2 | null;
  onPreguntas: (p: { requisito: string; pregunta: string }[]) => void;
  jobUrl: string;
  match: HandoffMatch | null;
  medido: Medido | null;
  onRestart: () => void;
  onBack: () => void;
}) {
  const [tab, setTab] = useState<"cv" | "diagnostico" | "form">("cv");

  return (
    <div className="animate-rise">
      <p className="text-sm font-medium uppercase tracking-[0.18em] text-brand">Tu postulación para</p>
      <h1 className="mt-1 font-display text-3xl tracking-tight sm:text-4xl">
        {analysis.puesto} <span className="text-muted">· {analysis.empresa}</span>
      </h1>

      {match && medido && <MatchMedido inicial={match.score} medido={medido} />}

      {informe && <ResumenV2 informe={informe} />}

      <NextSteps jobUrl={jobUrl.trim()} title={analysis.puesto} company={analysis.empresa} />

      <div className="mt-6 inline-flex rounded-full bg-white p-1 text-sm ring-1 ring-black/[0.08]">
        {(
          [
            ["cv", "CV optimizado"],
            ...(informe ? ([["diagnostico", "Diagnóstico"]] as const) : []),
            ["form", `Formulario (${generation.recomendaciones_formulario.length})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-full px-5 py-2 transition ${tab === key ? "bg-ink font-medium text-white" : "text-ink/70 hover:text-ink"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "cv" && <CvEditor doc={doc} setDoc={setDoc} context={contextFromAnalysis(analysis)} cambios={generation.cambios_clave} />}

      {tab === "diagnostico" && informe && <DiagnosticoV2 informe={informe} onPreguntas={onPreguntas} />}

      {tab === "form" && (
        <div className="mt-6 space-y-4">
          {generation.recomendaciones_formulario.map((f, i) => (
            <div key={i} className="rounded-3xl border border-line bg-paper p-5 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <h3 className="font-display text-xl tracking-tight">{f.campo}</h3>
                <CopyButton text={f.respuesta_sugerida} />
              </div>
              <p className="mt-3 whitespace-pre-line rounded-2xl bg-cream px-4 py-3 leading-relaxed">{f.respuesta_sugerida}</p>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                <span className="font-medium text-ink">Por qué funciona: </span>
                {f.por_que}
              </p>
              {f.tip && (
                <p className="mt-2 text-sm leading-relaxed text-sage">
                  <span className="font-medium">Tip: </span>
                  {f.tip}
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="mt-10 flex flex-col-reverse items-center justify-center gap-3 sm:flex-row">
        <button type="button" onClick={onBack} className="px-5 py-3 text-sm text-muted hover:text-ink">
          ← Ajustar respuestas
        </button>
        <button
          type="button"
          onClick={onRestart}
          className="rounded-full border border-line bg-paper px-6 py-3 text-sm font-medium transition hover:border-brand hover:text-brand"
        >
          Postularme a otra vacante
        </button>
      </div>
    </div>
  );
}

