"use client";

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

/** La matriz de la tarjeta: una fila por responsable y un segmento por etapa. Tocarla abre el panel. */
export function ContactMatrix({ it, onOpen }: { it: TrackItem; onOpen: () => void }) {
  const groups = byRole(it);
  if (!groups.length) return null;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Responsables: ${funnelSummary(it)}. Ver y marcar etapas`}
      className="mt-2 block w-full rounded-lg p-2 text-left ring-1 ring-black/10 outline-none hover:bg-black/[0.02] focus-visible:ring-2 focus-visible:ring-ink"
    >
      <span className="block text-[11px] font-semibold">Responsables</span>
      <span className="block text-[10px] text-ink/60">{funnelSummary(it)}</span>
      <span className="mt-1 flex justify-end gap-0.5 text-[8px] text-ink/60" aria-hidden>
        {STAGES.slice(1).map((s) => (
          <span key={s.id} className="w-5 text-center">
            {s.short}
          </span>
        ))}
      </span>
      <span className="block space-y-1.5" aria-hidden>
        {groups.map(({ role, contacts }) => (
          <span key={role.id} className="block">
            <span className="block text-[9px] font-semibold uppercase tracking-wide text-ink/60">{role.label}</span>
            {contacts.map((c) => {
              const rank = RANK[stageOf(it, c)];
              return (
                <span key={c.url} className="mt-0.5 flex items-center gap-0.5">
                  <span className="min-w-0 flex-1 truncate pr-1 text-[11px]">{c.name}</span>
                  {STAGES.slice(1).map((s) => (
                    <span
                      key={s.id}
                      className={`h-2 w-5 shrink-0 rounded-sm ${s.id === "refirio" && role.id !== "refiere" ? "bg-transparent" : RANK[s.id] <= rank ? SEG[s.id] : "bg-black/10"}`}
                    />
                  ))}
                </span>
              );
            })}
          </span>
        ))}
      </span>
    </button>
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
