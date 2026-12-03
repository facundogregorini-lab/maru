"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import CompanyTile from "@/components/busquedas/CompanyTile";
import { handoffJob, type HandoffTarget } from "@/lib/match/clientStore";
import {
  ARTIFACT_LABELS,
  CONTACT_KINDS,
  CONTACT_STATUSES,
  STATUSES,
  TRACKER_EVENT,
  jobFromPage,
  TRACKER_KEY,
  contactedCount,
  listTracked,
  markApplied,
  nextAction,
  removeTracked,
  setContactStatus,
  setNotes,
  setStatus,
  trackSteps,
  upsertTracked,
  type ArtifactKind,
  type TrackItem,
  type TrackStatus,
  type TrackStep,
} from "@/lib/tracker";

/** Las tarjetas del seguimiento, al día con lo que hagan las otras herramientas (y otras pestañas). */
function useTracked(): TrackItem[] | null {
  const [items, setItems] = useState<TrackItem[] | null>(null);
  useEffect(() => {
    const refresh = () => setItems(listTracked());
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
  }, []);
  return items;
}

const DOT: Record<TrackStatus, string> = {
  guardada: "bg-[#c9ced4]",
  postulada: "bg-[#2457d6]",
  entrevista: "bg-[#d4831c]",
  oferta: "bg-neon",
  descartada: "bg-[#e2553d]",
};

const fmtDate = (t: number) => new Date(t).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

/** Tablero tipo kanban como el "Job Tracker" de jobright: columnas por estado; en celular, pestañas. */
export default function TrackerBoard() {
  const items = useTracked();
  const router = useRouter();

  // Viene de la extensión ("Guardar en mi seguimiento"): sumamos la postulación y limpiamos la URL.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const url = q.get("add");
    if (!url || !/^https?:\/\//.test(url)) return;
    const job = jobFromPage(q.get("title") ?? "", url);
    upsertTracked({ ...job, jobUrl: url, artifact: "extension" });
    router.replace("/seguimiento");
  }, [router]);
  const [tab, setTab] = useState<TrackStatus>("guardada");
  const [adding, setAdding] = useState(false);

  if (items === null) return <div className="h-64 animate-pulse rounded-2xl bg-white" aria-busy="true" />;

  const by = (s: TrackStatus) => items.filter((it) => it.status === s);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3 py-1">
        <p className="text-[13px]" aria-live="polite">
          {items.length === 0 ? "Todavía no seguís ninguna postulación" : `${items.length} ${items.length === 1 ? "postulación" : "postulaciones"} en seguimiento`}
          <span className="text-ink/50"> · se guarda en este navegador y, si ingresás, en tu cuenta</span>
        </p>
        <button
          type="button"
          onClick={() => setAdding((a) => !a)}
          aria-expanded={adding}
          className="press ml-auto rounded-full bg-ink px-4 py-2 text-[13px] font-semibold text-white hover:bg-black"
        >
          + Agregar una postulación
        </button>
      </div>
      {adding && <AddForm onDone={() => setAdding(false)} />}
      <PendingContacts items={items} onShow={() => setTab("postulada")} />

      {items.length === 0 && !adding ? (
        <Empty />
      ) : (
        <>
          {/* Celular y tablet: una columna a la vez. */}
          <div role="tablist" aria-label="Estados" className="mt-3 flex gap-1.5 overflow-x-auto pb-1 lg:hidden">
            {STATUSES.map((s) => (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={tab === s.id}
                onClick={() => setTab(s.id)}
                className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium ${tab === s.id ? "bg-ink text-white" : "bg-white hover:bg-black/[0.05]"}`}
              >
                {s.label}
                <span className={`rounded-full px-1.5 text-[11px] ${tab === s.id ? "bg-white/20" : "bg-[#f2f4f5]"}`}>{by(s.id).length}</span>
              </button>
            ))}
          </div>
          <div className="mt-3 lg:hidden">
            <Column status={tab} items={by(tab)} />
          </div>

          {/* Escritorio: el tablero completo. */}
          <div className="mt-3 hidden gap-3 lg:grid lg:grid-cols-5">
            {STATUSES.map((s) => (
              <section key={s.id} aria-label={s.label} className="min-w-0 rounded-2xl bg-[#eceef0] p-2">
                <h2 className="flex items-center gap-2 px-2 pb-2 pt-1 text-[13px] font-semibold">
                  <span className={`h-2.5 w-2.5 rounded-full ${DOT[s.id]}`} aria-hidden />
                  {s.label}
                  <span className="ml-auto rounded-full bg-white px-2 text-[11px]">{by(s.id).length}</span>
                </h2>
                <Column status={s.id} items={by(s.id)} compact />
              </section>
            ))}
          </div>
        </>
      )}
    </>
  );
}

const HINTS: Record<TrackStatus, string> = {
  guardada: "Las búsquedas que guardaste o para las que armaste algo con Maru.",
  postulada: "Cuando te postules, tocá «Ya me postulé» en la tarjeta y pasa acá sola.",
  entrevista: "¿Te llamaron? Practicá la entrevista con Maru.",
  oferta: "Las que llegaron a una oferta. ¡Ojalá se llene!",
  descartada: "Las que no avanzaron o dejaste de lado.",
};

function Column({ status, items, compact = false }: { status: TrackStatus; items: TrackItem[]; compact?: boolean }) {
  if (items.length === 0) return <p className={`rounded-xl border border-dashed border-black/10 p-4 text-center text-xs text-ink/50 ${compact ? "" : "bg-white"}`}>{HINTS[status]}</p>;
  return (
    <ul className="space-y-2">
      {items.map((it) => (
        <li key={it.id}>
          <Card it={it} />
        </li>
      ))}
    </ul>
  );
}

function Card({ it }: { it: TrackItem }) {
  const router = useRouter();
  const [notesOpen, setNotesOpen] = useState(!!it.notes);
  const [notes, setNotesDraft] = useState(it.notes);
  // La nota puede cambiar en otra pestaña o dispositivo: mientras no se está escribiendo, se muestra la última.
  const [editing, setEditing] = useState(false);
  const [base, setBase] = useState(it.notes);
  useEffect(() => {
    if (editing) return;
    setNotesDraft(it.notes);
    setBase(it.notes);
    if (it.notes) setNotesOpen(true);
  }, [it.notes, editing]);

  async function go(to: HandoffTarget) {
    let jobText = it.jobText ?? "";
    let jobUrl = it.jobUrl;
    // Guardada desde Búsquedas: el texto del aviso está en el inventario (así la herramienta no tiene que leer el link).
    if (!jobText && /^[a-f0-9]{6,40}$/.test(it.id)) {
      try {
        const res = await fetch(`/api/match/oportunidad?id=${encodeURIComponent(it.id)}`);
        if (res.ok) {
          const d = (await res.json()) as { url?: string; text?: string };
          jobText = d.text ?? "";
          jobUrl = jobUrl || (d.url ?? "");
        }
      } catch {
        // sin el texto, la herramienta lee el link
      }
    }
    handoffJob(to, { id: it.id, jobUrl, jobText, title: it.title, company: it.company });
    router.push(`/${to}#empezar`);
  }

  const action = nextAction(it);
  const [contactsOpen, setContactsOpen] = useState(false);
  const steps = trackSteps(it);
  // Lo que no es un paso (carta, práctica, video) sigue como etiqueta.
  const extras = it.artifacts.filter((a) => EXTRA_KINDS.includes(a.kind));

  function act() {
    if (!action) return;
    if (action.kind === "tool") void go(action.to);
    else if (action.kind === "aplicar") markApplied(it.id);
    else setContactsOpen(true);
  }

  return (
    <article className="rounded-xl bg-white p-3 ring-1 ring-black/[0.04]">
      <div className="flex gap-3">
        <CompanyTile name={it.company || it.title} size={36} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-snug">{it.title || "Búsqueda sin título"}</h3>
          <p className="truncate text-xs text-ink/70">{it.company || "Empresa sin nombre"}</p>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-ink/50">
        Agregada el {fmtDate(it.createdAt)}
        {it.updatedAt - it.createdAt > 60_000 && ` · actualizada el ${fmtDate(it.updatedAt)}`}
      </p>
      {steps.length > 0 && (
        <ul className="mt-2 space-y-1" aria-label="Pasos de la postulación">
          {steps.map((st) => (
            <Step key={st.id} step={st} />
          ))}
        </ul>
      )}
      {extras.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1" aria-label="Lo que armaste con Maru">
          {extras.map((a) => (
            <li key={a.kind} className="rounded-md bg-neon/15 px-1.5 py-0.5 text-[10px] font-medium">
              ✓ {ARTIFACT_LABELS[a.kind]}
            </li>
          ))}
        </ul>
      )}

      <label className="mt-3 flex items-center gap-2 text-xs">
        <span className="sr-only">Estado</span>
        <span className={`h-2 w-2 shrink-0 rounded-full ${DOT[it.status]}`} aria-hidden />
        <select
          value={it.status}
          onChange={(e) => setStatus(it.id, e.target.value as TrackStatus)}
          className="w-full rounded-lg bg-[#f2f4f5] px-2 py-1.5 text-xs font-medium outline-none focus:ring-2 focus:ring-ink"
        >
          {STATUSES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.one}
            </option>
          ))}
        </select>
      </label>

      {notesOpen && (
        <textarea
          value={notes}
          onChange={(e) => setNotesDraft(e.target.value)}
          onFocus={() => {
            setEditing(true);
            setBase(it.notes);
          }}
          onBlur={() => {
            setEditing(false);
            // Sólo se guarda si la persona cambió algo: un borrador viejo no pisa una nota más nueva.
            if (notes !== base) setNotes(it.id, notes.trim());
          }}
          rows={2}
          placeholder="Con quién hablaste, fechas, próximos pasos…"
          aria-label="Notas"
          className="mt-2 w-full resize-y rounded-lg bg-[#f2f4f5] px-2 py-1.5 text-xs outline-none placeholder:text-ink/40 focus:ring-2 focus:ring-ink"
        />
      )}

      {action && !(action.kind === "contactar" && contactsOpen) && (
        <button
          type="button"
          onClick={act}
          className={`press mt-2 block w-full rounded-lg py-2 text-center text-xs font-semibold ${action.kind === "tool" && action.to === "carta" ? "bg-ink text-white hover:bg-black" : "bg-neon"}`}
        >
          {action.label}
        </button>
      )}
      {contactsOpen && <Contacts it={it} onClose={() => setContactsOpen(false)} />}

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 whitespace-nowrap text-[11px]">
        {it.jobUrl && (
          <a href={it.jobUrl} target="_blank" rel="noopener noreferrer nofollow" className="font-medium hover:underline">
            Ver aviso ↗
          </a>
        )}
        {!notesOpen && (
          <button type="button" onClick={() => setNotesOpen(true)} className="font-medium hover:underline">
            + Nota
          </button>
        )}
        {!contactsOpen && it.status !== "guardada" && action?.kind !== "contactar" && (
          <button type="button" onClick={() => setContactsOpen(true)} className="font-medium hover:underline">
            Responsables{it.contacts?.length ? ` (${contactedCount(it)}/${it.contacts.length})` : ""}
          </button>
        )}
        <button
          type="button"
          onClick={() => window.confirm(`¿Sacar “${it.title || it.company}” de tu seguimiento?`) && removeTracked(it.id)}
          className="ml-auto text-ink/50 hover:text-danger"
        >
          Borrar
        </button>
      </div>
    </article>
  );
}

const EXTRA_KINDS: ArtifactKind[] = ["carta", "entrevista", "video"];

const STEP_STYLE: Record<TrackStep["state"], { dot: string; text: string; mark: string; sr: string }> = {
  hecho: { dot: "bg-neon ring-neon-deep", text: "text-ink", mark: "✓", sr: "Hecho" },
  pendiente: { dot: "bg-white ring-ink/30", text: "text-ink/60", mark: "", sr: "Pendiente" },
  alerta: { dot: "bg-[#ffe1b3] ring-[#c77700]", text: "text-[#8a5200]", mark: "!", sr: "Falta" },
};

function Step({ step }: { step: TrackStep }) {
  const st = STEP_STYLE[step.state];
  return (
    <li className={`flex items-center gap-2 text-[11px] ${st.text}`}>
      <span className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full text-[8px] font-bold text-ink ring-1 ${st.dot}`} aria-hidden>
        {st.mark}
      </span>
      <span>
        <span className="sr-only">{st.sr}: </span>
        {step.label}
      </span>
    </li>
  );
}

/** Responsables de la búsqueda: los que trajo la extensión, con lo que la persona hizo con cada uno. */
function Contacts({ it, onClose }: { it: TrackItem; onClose: () => void }) {
  const contacts = it.contacts ?? [];
  const [copied, setCopied] = useState("");
  async function copy(url: string, note: string) {
    try {
      await navigator.clipboard.writeText(note);
      setCopied(url);
    } catch {
      setCopied("");
    }
  }
  return (
    <section aria-label="Responsables de la búsqueda" className="mt-2 rounded-lg bg-[#f5f6f7] p-2.5 text-xs">
      <div className="flex items-center justify-between">
        <h4 className="font-semibold">Responsables de la búsqueda</h4>
        <button type="button" onClick={onClose} className="min-h-8 px-1 text-[11px] text-ink/60 hover:text-ink">
          Cerrar
        </button>
      </div>
      {contacts.length === 0 ? (
        <div className="mt-1 space-y-2 leading-relaxed text-ink/75">
          <p>La extensión busca en tu LinkedIn a quien lidera el equipo, a quien recluta y a People, y te prepara cada invitación. Vos decidís a quién mandarla.</p>
          <p>
            Abrí el aviso, tocá el ícono de Maru en Chrome y elegí <strong>«Contactos de esta vacante»</strong>. Lo que encuentre aparece acá.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            {it.jobUrl && (
              <a href={it.jobUrl} target="_blank" rel="noopener noreferrer nofollow" className="press rounded-full bg-ink px-3 py-1.5 font-semibold text-white hover:bg-black">
                Abrir el aviso ↗
              </a>
            )}
            <Link href="/extension" className="font-semibold underline underline-offset-2">
              ¿No tenés la extensión?
            </Link>
          </div>
        </div>
      ) : (
        <ul className="mt-2 space-y-2">
          {contacts.map((c) => (
            <li key={c.url} className="rounded-lg bg-white p-2">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">{c.name}</p>
                  <p className="truncate text-[11px] text-ink/60">{c.role}</p>
                </div>
                {CONTACT_KINDS[c.kind] && <span className="shrink-0 rounded-md bg-neon/15 px-1.5 py-0.5 text-[10px] font-medium">{CONTACT_KINDS[c.kind]}</span>}
              </div>
              <div role="radiogroup" aria-label={`Estado con ${c.name}`} className="mt-1.5 flex flex-wrap gap-1">
                {CONTACT_STATUSES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={c.status === s.id}
                    onClick={() => setContactStatus(it.id, c.url, s.id)}
                    className={`rounded-full px-2 py-1 text-[10px] font-medium ring-1 ${c.status === s.id ? "bg-neon ring-neon-deep" : "bg-white ring-black/15 hover:bg-black/[0.04]"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex gap-3 text-[11px]">
                {c.note && (
                  <button type="button" onClick={() => copy(c.url, c.note ?? "")} className="font-semibold hover:underline">
                    {copied === c.url ? "Copiada ✓" : "Copiar invitación"}
                  </button>
                )}
                <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold hover:underline">
                  Abrir perfil ↗
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Aviso arriba del tablero: postuladas en las que todavía no se contactó a nadie. */
function PendingContacts({ items, onShow }: { items: TrackItem[]; onShow: () => void }) {
  const n = items.filter((it) => it.status === "postulada" && contactedCount(it) === 0).length;
  if (n === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3 rounded-2xl bg-white px-4 py-2.5 text-[13px] ring-1 ring-black/[0.04]">
      <span>
        <strong>
          {n} {n === 1 ? "postulada" : "postuladas"}
        </strong>{" "}
        sin responsables contactados. Escribirle a quien decide suma respuestas.
      </span>
      <button type="button" onClick={onShow} className="press rounded-full bg-ink px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-black lg:hidden">
        Ver cuáles
      </button>
    </div>
  );
}

function AddForm({ onDone }: { onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [jobUrl, setJobUrl] = useState("");
  const [status, setStatusDraft] = useState<TrackStatus>("postulada");
  const field = "w-full rounded-lg bg-[#f2f4f5] px-3 py-2 text-sm outline-none placeholder:text-ink/40 focus:ring-2 focus:ring-ink";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    upsertTracked({ title, company, jobUrl, status, force: true });
    onDone();
  }

  return (
    <form onSubmit={submit} className="mt-3 grid gap-2 rounded-2xl bg-white p-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_auto_auto]">
      <input required value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Puesto" aria-label="Puesto" className={field} />
      <input required value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Empresa" aria-label="Empresa" className={field} />
      <input type="url" inputMode="url" value={jobUrl} onChange={(e) => setJobUrl(e.target.value)} placeholder="Link del aviso (opcional)" aria-label="Link del aviso" className={field} />
      <select value={status} onChange={(e) => setStatusDraft(e.target.value as TrackStatus)} aria-label="Estado" className={field}>
        {STATUSES.map((s) => (
          <option key={s.id} value={s.id}>
            {s.one}
          </option>
        ))}
      </select>
      <button type="submit" className="press rounded-full bg-neon px-5 py-2 text-sm font-bold uppercase">
        Agregar
      </button>
    </form>
  );
}

function Empty() {
  return (
    <div className="mt-4 rounded-2xl bg-white p-8 text-center sm:p-12">
      <p className="text-xl font-semibold">Tu seguimiento está vacío</p>
      <p className="mx-auto mt-2 max-w-md text-sm text-ink/70">
        Cuando guardes una búsqueda o armes un CV, una carta o una práctica de entrevista con Maru, la postulación aparece acá sola. Después la movés de estado a medida que avanza.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link href="/busquedas" className="press rounded-full bg-ink px-6 py-3 text-sm font-medium text-white hover:bg-black">
          Ver búsquedas
        </Link>
        <Link href="/match#empezar" className="press rounded-full bg-neon px-6 py-3 text-sm font-bold uppercase">
          Mi match
        </Link>
      </div>
    </div>
  );
}
