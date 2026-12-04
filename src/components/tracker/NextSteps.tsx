"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { EXTENSION_STORE_URL } from "@/lib/extensionVersion";
import {
  STATUSES,
  TRACKER_EVENT,
  TRACKER_KEY,
  contactedCount,
  activeContacts,
  findTracked,
  hasArtifact,
  markApplied,
  markFormFilled,
  unmarkApplied,
  type TrackItem,
} from "@/lib/tracker";

const fmtDate = (t: number) => new Date(t).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

/** La tarjeta de esta vacante en el seguimiento, al día con lo que hagan la extensión u otras pestañas. */
function useTrackedJob(job: { jobUrl: string; title: string; company: string }): TrackItem | null {
  const [item, setItem] = useState<TrackItem | null>(null);
  const { jobUrl, title, company } = job;
  useEffect(() => {
    const refresh = () => setItem(findTracked({ jobUrl, title, company }));
    const onStorage = (e: StorageEvent) => {
      if (e.key === TRACKER_KEY) refresh();
    };
    refresh();
    window.addEventListener(TRACKER_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TRACKER_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [jobUrl, title, company]);
  return item;
}

/**
 * Último paso después de armar la postulación: los pasos que faltan, en orden. Completar el formulario con la
 * extensión (que encuentra esta postulación por el link del aviso, extension/bridge.js), marcar «Ya me postulé»
 * (la tarjeta pasa a Postulada) y contactar a quienes deciden. Todo queda anotado en el seguimiento.
 */
export default function NextSteps({ jobUrl, title, company }: { jobUrl: string; title: string; company: string }) {
  const item = useTrackedJob({ jobUrl, title, company });
  const linked = /^https?:\/\//i.test(jobUrl);
  const filled = !!item && hasArtifact(item, "extension");
  const applied = !!item && item.status !== "guardada";
  const contacts = item ? activeContacts(item) : [];
  const contacted = item ? contactedCount(item) : 0;
  const done = 1 + (filled ? 1 : 0) + (applied ? 1 : 0) + (contacted > 0 ? 1 : 0);
  const statusLabel = item ? (STATUSES.find((s) => s.id === item.status)?.one ?? "") : "";

  return (
    <section aria-labelledby="siguientes-pasos" className="mt-6 rounded-3xl bg-brand-soft p-5 ring-1 ring-brand/20 sm:p-7">
      <h2 id="siguientes-pasos" className="font-display text-xl font-semibold tracking-tight sm:text-2xl">
        Lo que falta para postularte
      </h2>
      {item && (
        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink/80">
          <span>
            Quedó en tu seguimiento como <strong>{statusLabel}</strong>.
          </span>
          <Link href="/seguimiento" className="font-semibold underline underline-offset-4">
            Ver seguimiento
          </Link>
        </p>
      )}

      <ol className="mt-4 divide-y divide-black/[0.06] rounded-2xl bg-white px-4 sm:px-5">
        <Row n={1} done title="CV a medida y respuestas" detail="Listos para el formulario." />

        <Row
          n={2}
          done={filled}
          title="Completá el formulario con la extensión"
          detail={filled ? "Formulario completado." : linked ? undefined : "La extensión reconoce la postulación por el link del aviso, y esta se armó con el texto pegado. Para que use este CV, volvé a empezar con el link del aviso o descargá el PDF y adjuntalo a mano."}
        >
          {!filled && linked && (
            <>
              <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed text-ink/80">
                <li>
                  Abrí el aviso y tocá <strong>Postularme</strong> (o <strong>Apply</strong>) hasta llegar al formulario.
                </li>
                <li>
                  Tocá el ícono de Maru en Chrome o usá <strong>Alt + Shift + M</strong>. Completa los campos con este CV y estas respuestas; vos revisás y enviás.
                </li>
                <li>
                  Si la extensión te pide <strong>«Cargá tu CV una vez»</strong>, descargá este CV en PDF, cargalo ahí y tocá <strong>Leer mi CV</strong> (tarda unos 20 segundos). Es una sola vez por navegador.
                </li>
              </ol>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <a href={jobUrl} target="_blank" rel="noopener noreferrer" className="press inline-flex h-11 items-center justify-center rounded-full bg-ink px-5 text-sm font-medium text-white">
                  Abrir el aviso ↗
                </a>
                {item && (
                  <button type="button" onClick={() => markFormFilled(item.id)} className="press inline-flex h-11 items-center rounded-full bg-white px-4 text-sm font-medium ring-1 ring-black/15 hover:bg-black/[0.03]">
                    Ya lo completé
                  </button>
                )}
              </div>
              <p className="mt-2 text-xs text-muted">
                Usá el mismo navegador donde armaste esta postulación. Si el aviso es de LinkedIn u otra bolsa y el formulario está en otro sitio, la extensión adjunta tu CV general.{" "}
                <a href={EXTENSION_STORE_URL} target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-2">
                  ¿No tenés la extensión? Agregala a Chrome
                </a>
              </p>
            </>
          )}
        </Row>

        <Row
          n={3}
          done={applied}
          title="Enviá la postulación"
          detail={applied ? (item?.appliedAt ? `Postulada el ${fmtDate(item.appliedAt)}. Ya está en Postuladas.` : "Ya está en tu seguimiento.") : "Cuando la mandes, marcala acá: pasa a Postuladas con la fecha."}
        >
          {item && !applied && (
            <button type="button" onClick={() => markApplied(item.id)} className="press h-12 w-full rounded-full bg-neon text-base font-bold sm:w-auto sm:px-10">
              Ya me postulé
            </button>
          )}
          {item?.status === "postulada" && (
            <button type="button" onClick={() => unmarkApplied(item.id)} className="min-h-11 text-sm text-muted underline underline-offset-4 hover:text-ink">
              Deshacer
            </button>
          )}
        </Row>

        <Row
          n={4}
          done={contacted > 0}
          title="Contactá a quienes deciden"
          detail={
            contacts.length > 0
              ? `${contacted} de ${contacts.length} contactados. Anotá en el seguimiento a quién le escribiste.`
              : "La extensión busca en tu LinkedIn a quien lidera el equipo, a quien recluta y a People, y te prepara cada invitación. Vos decidís a quién mandarla."
          }
        >
          {contacts.length > 0 ? (
            <Link href="/seguimiento" className="press inline-flex h-11 items-center rounded-full bg-ink px-5 text-sm font-medium text-white">
              Ver responsables en el seguimiento
            </Link>
          ) : (
            linked && (
              <p className="text-sm text-ink/80">
                Con el aviso abierto, tocá el ícono de Maru y elegí <strong>«Contactos de esta vacante»</strong>. Lo que encuentre queda en tu seguimiento.
              </p>
            )
          )}
        </Row>
      </ol>

      <div className="mt-4 flex items-center gap-3" aria-hidden>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-white">
          <div className="h-2 rounded-full bg-neon-deep transition-[width]" style={{ width: `${(done / 4) * 100}%` }} />
        </div>
        <span className="text-sm font-semibold">{done} de 4 pasos</span>
      </div>
    </section>
  );
}

function Row({ n, done, title, detail, children }: { n: number; done: boolean; title: string; detail?: string; children?: ReactNode }) {
  return (
    <li className="flex gap-4 py-4">
      <span
        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${done ? "bg-neon" : "ring-2 ring-inset ring-ink"}`}
        aria-hidden
      >
        {done ? "✓" : n}
      </span>
      <div className="min-w-0 flex-1 space-y-2 pt-1">
        <p className="font-semibold">
          <span className="sr-only">{done ? "Hecho: " : "Pendiente: "}</span>
          {title}
        </p>
        {detail && <p className={`text-sm leading-relaxed ${done ? "text-brand-dark" : "text-ink/75"}`}>{detail}</p>}
        {children}
      </div>
    </li>
  );
}
