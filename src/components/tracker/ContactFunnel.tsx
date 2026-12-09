"use client";

import { useState } from "react";
import type { OutreachRole } from "@/lib/odds/config";
import { contactStepGain, outreachRole } from "@/lib/odds/card";
import { activeContacts, setContactStatus, setReferral, type ContactStatus, type TrackContact, type TrackItem } from "@/lib/tracker";
import { pts } from "@/components/tracker/InterviewOdds";

/**
 * El embudo de los responsables de una búsqueda: en qué etapa está cada uno (sin contactar, invitación, mensaje,
 * respondió y, para quien puede referirte, «te refirió»). La matriz va en la tarjeta; las etapas, en el panel.
 */

const ROLES: { id: OutreachRole; label: string; short: string }[] = [
  { id: "decide", label: "Deciden", short: "Decide" },
  { id: "recluta", label: "Reclutan", short: "Recluta" },
  { id: "refiere", label: "Pueden referirte", short: "Refiere" },
];

/** Etapas en orden. «refirio» no es un estado del contacto: es el referido de la tarjeta, marcado desde su ficha. */
type Stage = Exclude<ContactStatus, "descartado"> | "refirio";
const STAGES: { id: Stage; label: string; short: string }[] = [
  { id: "pendiente", label: "Sin contactar", short: "" },
  { id: "enviada", label: "Invitación", short: "Inv." },
  { id: "mensaje", label: "Mensaje", short: "Msj." },
  { id: "respondio", label: "Respondió", short: "Resp." },
  { id: "refirio", label: "Te refirió", short: "Ref." },
];
const RANK: Record<Stage, number> = { pendiente: 0, enviada: 1, mensaje: 2, respondio: 3, refirio: 4 };
/** Colores por etapa: además del tono cambian de claridad, para distinguirlas sin depender del color. */
const FILL: Record<Stage, string> = {
  pendiente: "bg-[#e4e6e9] text-ink",
  enviada: "bg-[#c9f3e0] text-ink",
  mensaje: "bg-[#7fe3b8] text-ink",
  respondio: "bg-[#00744d] text-white",
  refirio: "bg-ink text-white",
};
const SEG: Record<Stage, string> = { pendiente: "bg-black/10", enviada: "bg-[#c9f3e0]", mensaje: "bg-[#7fe3b8]", respondio: "bg-[#00744d]", refirio: "bg-ink" };

const stageOf = (it: TrackItem, c: TrackContact): Stage => (it.referral && it.referralBy === c.url ? "refirio" : (c.status as Exclude<ContactStatus, "descartado">));

/** Responsables activos ordenados por rol (deciden, reclutan, pueden referirte). */
export function byRole(it: TrackItem): { role: (typeof ROLES)[number]; contacts: TrackContact[] }[] {
  const list = activeContacts(it);
  return ROLES.map((role) => ({ role, contacts: list.filter((c) => outreachRole(c.kind) === role.id) })).filter((g) => g.contacts.length > 0);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** «6 invitaciones · 2 mensajes · 0 respuestas», contando a cada uno por la etapa más alta a la que llegó. */
export function funnelSummary(it: TrackItem): string {
  const list = activeContacts(it);
  const at = (k: number) => list.filter((c) => RANK[stageOf(it, c)] >= k).length;
  return `${plural(at(1), "invitación", "invitaciones")} · ${plural(at(2), "mensaje", "mensajes")} · ${plural(at(3), "respuesta", "respuestas")}`;
}

/** El responsable cuyo paso siguiente (invitación o mensaje) más suma: el mismo que nombra la estimación. */
export function nextContact(it: TrackItem): { c: TrackContact; stage: "enviada" | "mensaje"; gainPp: number } | null {
  let best: { c: TrackContact; stage: "enviada" | "mensaje"; gainPp: number } | null = null;
  for (const c of activeContacts(it)) {
    const g = contactStepGain(it, c.url);
    if (g && (!best || g.gainPp > best.gainPp)) best = { c, ...g };
  }
  return best;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

/**
 * Responsables en la tarjeta: cerrado por defecto, con el resumen del embudo y un botón que abre en LinkedIn el
 * perfil de quien más suma (y copia la invitación, si la extensión la dejó escrita). «Ver los N» despliega la matriz.
 */
export function ContactMatrix({ it, onOpen }: { it: TrackItem; onOpen: () => void }) {
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState<{ url: string; stage: "enviada" | "mensaje"; copied: boolean } | null>(null);
  const groups = byRole(it);
  const list = groups.flatMap((g) => g.contacts);
  if (!list.length) return null;
  const at = (k: number) => list.filter((c) => RANK[stageOf(it, c)] >= k).length;
  const contacted = at(1);
  const next = nextContact(it);
  const role = next ? ROLES.find((r) => r.id === outreachRole(next.c.kind)) : undefined;
  const bar = [
    { n: at(3), cls: SEG.respondio },
    { n: at(2) - at(3), cls: SEG.mensaje },
    { n: at(1) - at(2), cls: SEG.enviada },
  ];

  async function write() {
    if (!next) return;
    let copied = false;
    if (next.stage === "enviada" && next.c.note) {
      try {
        await navigator.clipboard.writeText(next.c.note);
        copied = true;
      } catch {
        copied = false;
      }
    }
    setOpened({ url: next.c.url, stage: next.stage, copied });
  }
  const pending = opened && list.find((c) => c.url === opened.url);
  const pendingDone = pending && RANK[stageOf(it, pending)] >= RANK[opened.stage];

  return (
    <section aria-label="Responsables de la búsqueda" className="mt-2 rounded-lg p-2 ring-1 ring-black/10">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="text-[11px] font-semibold">Responsables</h4>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="min-h-6 text-[10px] font-medium text-ink/60 hover:text-ink">
          {open ? "Ocultar" : `Ver los ${list.length}`}
        </button>
      </div>
      <p className="text-[10px] text-ink/60">
        {contacted} de {list.length} contactados · {plural(at(3), "respuesta", "respuestas")}
      </p>
      <div className="mt-1 flex h-1 overflow-hidden rounded-full bg-black/10" aria-hidden>
        {bar.map((b, i) => (b.n > 0 ? <span key={i} className={b.cls} style={{ width: `${(b.n / list.length) * 100}%` }} /> : null))}
      </div>

      {pending && !pendingDone ? (
        <div className="mt-2 rounded-md bg-[#f5f6f7] px-2 py-1.5 text-[11px]">
          <p className="leading-snug">
            {opened.copied ? "Copiamos tu invitación: pegala en LinkedIn. " : ""}¿Le mandaste {opened.stage === "enviada" ? "la invitación" : "el mensaje"} a {firstName(pending.name)}?
          </p>
          <div className="mt-1 flex gap-3">
            <button type="button" onClick={() => setContactStatus(it.id, pending.url, opened.stage)} className="min-h-7 font-semibold hover:underline">
              Sí, marcar
            </button>
            <button type="button" onClick={() => setOpened(null)} className="min-h-7 text-ink/60 hover:text-ink">
              Todavía no
            </button>
          </div>
        </div>
      ) : next ? (
        <>
          <a
            href={next.c.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={() => void write()}
            className="press mt-2 block rounded-lg bg-[#0a66c2] px-2 py-2 text-center text-[11px] font-semibold text-white hover:bg-[#004182]"
          >
            {next.stage === "enviada" ? "Invitá" : "Escribile"} a {firstName(next.c.name)} en LinkedIn ↗
          </a>
          <p className="mt-1 text-center text-[10px] text-ink/60">
            {role?.short}
            {next.gainPp >= 0.05 ? ` · ${pts(next.gainPp)}` : ""}
            {next.stage === "enviada" && next.c.note ? " · copia tu invitación" : ""}
          </p>
        </>
      ) : (
        <p className="mt-1.5 text-[10px] font-medium text-ink/70">{it.referral ? "Tenés un referido confirmado." : "Les escribiste a todos. Ahora, esperar respuestas."}</p>
      )}

      {open && (
        <button
          type="button"
          onClick={onOpen}
          aria-label="Marcar la etapa de cada responsable"
          className="mt-2 block w-full rounded-md p-1 text-left outline-none hover:bg-black/[0.02] focus-visible:ring-2 focus-visible:ring-ink"
        >
          <span className="flex justify-end gap-0.5 text-[8px] text-ink/60" aria-hidden>
            {STAGES.slice(1).map((s) => (
              <span key={s.id} className="w-5 text-center">
                {s.short}
              </span>
            ))}
          </span>
          <span className="block space-y-1.5" aria-hidden>
            {groups.map(({ role: r, contacts }) => (
              <span key={r.id} className="block">
                <span className="block text-[9px] font-semibold uppercase tracking-wide text-ink/60">{r.label}</span>
                {contacts.map((c) => {
                  const rank = RANK[stageOf(it, c)];
                  return (
                    <span key={c.url} className="mt-0.5 flex items-center gap-0.5">
                      <span className="min-w-0 flex-1 truncate pr-1 text-[11px]">{c.name}</span>
                      {STAGES.slice(1).map((s) => (
                        <span
                          key={s.id}
                          className={`h-2 w-5 shrink-0 rounded-sm ${s.id === "refirio" && r.id !== "refiere" ? "bg-transparent" : RANK[s.id] <= rank ? SEG[s.id] : "bg-black/10"}`}
                        />
                      ))}
                    </span>
                  );
                })}
              </span>
            ))}
          </span>
          <span className="mt-1.5 block text-center text-[10px] font-semibold">Marcar etapas</span>
        </button>
      )}
    </section>
  );
}

/** Las etapas de un responsable, para marcar a mano, y lo que suma su próximo paso. */
export function ContactStages({ it, c }: { it: TrackItem; c: TrackContact }) {
  const role = outreachRole(c.kind);
  const current = stageOf(it, c);
  const stages = STAGES.filter((s) => s.id !== "refirio" || role === "refiere");
  const gain = contactStepGain(it, c.url);
  function pick(s: Stage) {
    if (s === "refirio") return setReferral(it.id, current !== "refirio", c.url);
    if (current === "refirio") setReferral(it.id, false);
    setContactStatus(it.id, c.url, s);
  }
  const hint =
    current === "refirio"
      ? "Referido: ya cuenta en la estimación"
      : gain && gain.gainPp >= 0.05
        ? `${pts(gain.gainPp)} con ${gain.stage === "enviada" ? "la invitación" : "un mensaje"}`
        : current === "mensaje"
          ? "Esperando respuesta"
          : current === "respondio" && role === "refiere"
            ? "Pedile que te refiera"
            : null;
  return (
    <div className="mt-1.5">
      <div role="radiogroup" aria-label={`Etapa con ${c.name}`} className="flex flex-wrap gap-1">
        {stages.map((s) => {
          const on = s.id === current;
          const past = RANK[s.id] < RANK[current];
          return (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => pick(s.id)}
              className={`min-h-7 rounded-full px-2 text-[10px] font-medium leading-tight ring-1 ${on ? `${FILL[s.id]} ring-transparent` : past ? "bg-[#f2f8f5] text-ink/70 ring-black/10" : "bg-white text-ink/60 ring-black/15 hover:bg-black/[0.04]"}`}
            >
              {s.label}
            </button>
          );
        })}
      </div>
      {hint && <p className={`mt-1 text-[10px] font-medium ${gain ? "text-[#00704a]" : "text-ink/60"}`}>{hint}</p>}
    </div>
  );
}
