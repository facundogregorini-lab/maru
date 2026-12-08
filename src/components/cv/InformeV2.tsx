"use client";

import type { EstadoRequisito } from "@/lib/cv2/cruce";
import type { InformeV2 } from "@/lib/cv2/servidor";

/**
 * Diagnóstico del CV V2 (docs/CV-V2.md, etapa 6): encaje, calidad de comunicación y riesgo, por separado;
 * obligatorios, matriz requisito ↔ evidencia, qué cambió, brechas, preguntas y estrategia de postulación.
 */

const ESTADO: Record<EstadoRequisito, { label: string; cls: string }> = {
  cumple: { label: "Demostrado", cls: "bg-sage-soft text-sage" },
  parcial: { label: "A medias", cls: "bg-[#fdf3d7] text-[#7a5a12]" },
  desconocido: { label: "Sin documentar", cls: "border border-dashed border-brand/40 text-brand-dark" },
  no_demostrado: { label: "No demostrado", cls: "bg-danger/10 text-danger-dark" },
};

const RIESGO = {
  bajo: { label: "Bajo", cls: "text-sage" },
  medio: { label: "Medio", cls: "text-[#7a5a12]" },
  alto: { label: "Alto", cls: "text-danger-dark" },
} as const;

const MOTIVO: Record<string, string> = {
  cifra_sin_respaldo: "cifra sin respaldo",
  cifra_de_otra_empresa: "cifra de otra empresa",
  evidencia_de_otra_experiencia: "mezclaba experiencias",
  anios_inflados: "años de más",
  sin_evidencia: "sin evidencia",
  habilidad_sin_respaldo: "habilidad sin respaldo",
  duplicado: "repetido",
  titular_inflado: "nivel de más en el titular",
};

function Card({ title, value, hint, children }: { title: string; value: React.ReactNode; hint: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-3xl bg-paper p-5">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</p>
      <p className="mt-1 font-display text-3xl tracking-tight">{value}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted">{hint}</p>
      {children}
    </div>
  );
}

/** Los tres números arriba de todo: no se suman ni se promedian. */
export function ResumenV2({ informe }: { informe: InformeV2 }) {
  const { cruce, calidad } = informe;
  return (
    <section className="mt-6" aria-label="Diagnóstico de tu postulación">
      <div className="grid gap-3 sm:grid-cols-3">
        <Card title="Encaje con el puesto" value={cruce ? cruce.encaje.puntaje : "—"} hint={cruce ? cruce.encaje.explicacion : "Esta vacante se leyó antes de la versión nueva."} />
        <Card title="Cómo lo cuenta tu CV" value={calidad ? calidad.puntaje : "—"} hint={calidad ? "Estructura y tres revisiones: ATS, recruiter y quien contrata." : "No se pudo revisar esta vez."} />
        <Card title="Riesgo de quedar afuera" value={cruce ? <span className={RIESGO[cruce.riesgo.nivel].cls}>{RIESGO[cruce.riesgo.nivel].label}</span> : "—"} hint={cruce?.riesgo.motivos[0] ?? "No vemos obligatorios ni condiciones sin cumplir."} />
      </div>
      <p className="mt-2 text-xs text-muted">Son lecturas de Maru sobre tu experiencia documentada: no son la nota de un ATS ni la probabilidad de que te llamen. Mejorar la redacción no cambia tu encaje.</p>
    </section>
  );
}

export default function DiagnosticoV2({ informe, onPreguntas }: { informe: InformeV2; onPreguntas?: (p: { requisito: string; pregunta: string }[]) => void }) {
  const { cruce, calidad, control, ciclos, estrategia, revisiones, evidencias } = informe;
  const debilidades = [...new Set(revisiones.flatMap((r) => r.debilidades))].slice(0, 5);
  const brechas = [...new Set([...estrategia.brechas, ...(cruce?.contradicciones.map((c) => c.detalle) ?? [])])].slice(0, 6);
  const aceptados = ciclos.filter((c) => c.aceptado);

  return (
    <div className="mt-6 space-y-6">
      {cruce && (
        <section className="rounded-3xl border border-line bg-paper p-5 sm:p-7">
          <h3 className="font-display text-xl tracking-tight">Lo que el puesto exige</h3>
          <p className="mt-1 text-sm text-muted">
            {cruce.obligatorios.total
              ? `Mostrás ${cruce.obligatorios.cumplidos} de ${cruce.obligatorios.total} requisitos obligatorios. Cuentan aparte del encaje: un puntaje alto no compensa un obligatorio que falta.`
              : "La publicación no marca requisitos obligatorios."}
          </p>
          {cruce.obligatorios.faltan.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {cruce.obligatorios.faltan.map((f) => (
                <li key={f} className="flex gap-2 text-danger-dark">
                  <span aria-hidden>○</span>
                  {f}
                </li>
              ))}
            </ul>
          )}
          {cruce.elegibilidad.length > 0 && (
            <>
              <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-muted">Condiciones para que te consideren</p>
              <ul className="mt-2 space-y-1 text-sm">
                {cruce.elegibilidad.map((e) => (
                  <li key={e.texto} className="flex gap-2">
                    <span aria-hidden>{e.estado === "cumple" ? "✓" : e.estado === "no_cumple" ? "✕" : "?"}</span>
                    <span>
                      {e.texto}
                      {e.estado === "desconocido" && <span className="text-muted"> · confirmalo antes de postularte</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}

      {cruce && cruce.requisitos.length > 0 && (
        <section className="rounded-3xl border border-line bg-paper p-5 sm:p-7">
          <h3 className="font-display text-xl tracking-tight">Cada requisito y tu evidencia</h3>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wider text-muted">
                <tr>
                  <th className="pb-2 pr-3 font-semibold">Requisito</th>
                  <th className="pb-2 pr-3 font-semibold">Peso</th>
                  <th className="pb-2 pr-3 font-semibold">Estado</th>
                  <th className="pb-2 font-semibold">Dónde se ve</th>
                </tr>
              </thead>
              <tbody>
                {cruce.requisitos.map((r) => {
                  const ev = r.evidencias.map((id) => evidencias[id]).filter(Boolean)[0];
                  return (
                    <tr key={r.id} className="border-t border-line align-top">
                      <td className="py-2.5 pr-3">
                        {r.texto}
                        {r.tipo === "obligatorio" && <span className="ml-1.5 text-xs text-muted">obligatorio</span>}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-muted">{r.peso}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`whitespace-nowrap rounded-full px-2.5 py-1 text-xs ${ESTADO[r.estado].cls}`}>{ESTADO[r.estado].label}</span>
                      </td>
                      <td className="py-2.5 text-muted">
                        {ev ? (
                          <>
                            {ev.empresa && <span className="font-medium text-ink">{ev.empresa}: </span>}
                            {ev.texto}
                          </>
                        ) : (
                          r.explicacion
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {cruce && cruce.preguntas.length > 0 && (
        <section className="rounded-3xl bg-sand p-5 sm:p-7">
          <h3 className="font-display text-xl tracking-tight">Preguntas que más suben tu encaje</h3>
          <p className="mt-1 text-sm text-muted">Es experiencia que quizás tenés y tu CV no cuenta. Si la respondés, Maru la usa; si no la tenés, no se agrega.</p>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
            {cruce.preguntas.map((p) => (
              <li key={p.requisito}>{p.pregunta}</li>
            ))}
          </ul>
          {onPreguntas && (
            <button type="button" onClick={() => onPreguntas(cruce.preguntas)} className="press mt-4 rounded-full bg-ink px-5 py-2.5 text-sm font-semibold text-white">
              Responderlas y rearmar mi CV
            </button>
          )}
        </section>
      )}

      <section className="rounded-3xl border border-line bg-paper p-5 sm:p-7">
        <h3 className="font-display text-xl tracking-tight">Qué hizo Maru con tu CV</h3>
        <ul className="mt-3 space-y-1.5 text-sm">
          {calidad && <li>{calidad.explicacion}</li>}
          {aceptados.map((c) => (
            <li key={c.n}>
              Revisión {c.n}: la calidad pasó de {c.antes} a {c.despues}.
            </li>
          ))}
          {ciclos.some((c) => !c.aceptado) && <li>Una revisión más no mejoraba el CV sin perder algo, así que quedó la versión anterior.</li>}
          {control.quitados.length > 0 && (
            <li>
              Sacamos {control.quitados.length === 1 ? "una frase" : `${control.quitados.length} frases`} que tu experiencia no respaldaba:
              <ul className="mt-1 space-y-1 pl-4 text-muted">
                {control.quitados.slice(0, 6).map((q, i) => (
                  <li key={i}>
                    «{q.texto}» ({MOTIVO[q.motivo] ?? q.motivo})
                  </li>
                ))}
              </ul>
            </li>
          )}
          {control.repuestos.some((r) => r.motivo === "esencial") && <li>Volvimos a poner logros de alcance que una versión más corta había dejado afuera.</li>}
        </ul>
      </section>

      {(brechas.length > 0 || debilidades.length > 0) && (
        <section className="rounded-3xl border border-line bg-paper p-5 sm:p-7">
          <h3 className="font-display text-xl tracking-tight">Brechas y riesgos</h3>
          <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
            {[...brechas, ...debilidades].map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="rounded-3xl bg-ink p-5 text-white sm:p-7">
        <h3 className="font-display text-xl tracking-tight">Cómo postularte</h3>
        {estrategia.posicionamiento && <p className="mt-2 text-sm leading-relaxed text-white/85">{estrategia.posicionamiento}</p>}
        {estrategia.argumentos.length > 0 && (
          <>
            <p className="mt-4 text-xs font-semibold uppercase tracking-wider text-white/60">Tus argumentos más fuertes</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-white/85">
              {estrategia.argumentos.slice(0, 5).map((a) => (
                <li key={a.texto}>{a.texto}</li>
              ))}
            </ul>
          </>
        )}
        <p className="mt-4 text-sm leading-relaxed text-white/85">{consejo(cruce?.riesgo.nivel ?? null)}</p>
      </section>
    </div>
  );
}

/** El consejo según el riesgo. Nunca promete una entrevista. */
export function consejo(riesgo: "bajo" | "medio" | "alto" | null): string {
  if (riesgo === "alto")
    return "Hay un obligatorio o una condición que hoy no se ve cumplida. Si de verdad lo cumplís, respondé las preguntas para que el CV lo muestre. Si no, postularte igual puede tener sentido, pero conviene hablar antes con quien recluta y contar cómo compensás esa brecha.";
  if (riesgo === "medio")
    return "Confirmá lo pendiente antes de postularte. Después, postulate y escribile a quien contrata con tus dos argumentos más fuertes; un referido del equipo ayuda más que cualquier ajuste del CV.";
  if (riesgo === "bajo") return "Postulate pronto y escribile a quien contrata con tus dos argumentos más fuertes. Si conocés a alguien del equipo, pedile un referido.";
  return "Postulate y escribile a quien contrata con tus logros más relevantes para el puesto.";
}
