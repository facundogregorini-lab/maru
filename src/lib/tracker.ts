import type { EligibilityLevel } from "./odds/config";
import { withPrediction, type ClosedReason, type OddsSnapshot } from "./odds/card";
import { oddsEventsFor } from "./odds/events";
import { load, save } from "./storage";
import { capture } from "./tracking/posthog";

/**
 * Seguimiento de postulaciones (el "Job Tracker" de jobright): vive en este navegador, como el perfil, y con sesión
 * se copia a la cuenta (src/lib/sync/client.ts).
 * Las herramientas de Maru crean y actualizan las tarjetas solas; la persona mueve el estado y anota.
 */

export const TRACKER_KEY = "maru:tracker:v1";
export const TRACKER_EVENT = "maru:tracker";

export type TrackStatus = "guardada" | "postulada" | "entrevista" | "oferta" | "descartada";
export type ArtifactKind = "cv" | "respuestas" | "carta" | "entrevista" | "video" | "extension";

export type TrackItem = {
  /** Id del inventario si existe; si no, un hash del link o de puesto + empresa. */
  id: string;
  title: string;
  company: string;
  /** Link del aviso. */
  jobUrl: string;
  /** Texto del aviso: sirve para mandarlo a otra herramienta con handoffJob. */
  jobText?: string;
  status: TrackStatus;
  artifacts: { kind: ArtifactKind; at: number }[];
  notes: string;
  /** Cuándo la persona marcó que se postuló («Ya me postulé» o al pasarla a Postulada). */
  appliedAt?: number;
  /** Responsables de la búsqueda que encontró la extensión en el LinkedIn de la persona, con lo que hizo con cada uno. */
  contacts?: TrackContact[];
  /** Pasos que la persona marcó como hechos a mano (los hizo fuera de Maru y no quedaron registrados). */
  marked?: ManualStep[];
  /** Encaje persona-aviso (0-100) que calculó Maru: rol, nivel y requisitos, sin preferencias ni calidad del CV. */
  fit?: TrackFit;
  /** Elegibilidad para el aviso (permiso de trabajo, requisitos excluyentes). Sin dato: «desconocida». */
  eligibility?: TrackEligibility;
  /** La persona confirmó que alguien de la empresa la refirió (fecha). Mandar un mensaje no es un referido. */
  referral?: number;
  /** Link del perfil del responsable que la refirió, si lo marcó desde su ficha («Te refirió»). */
  referralBy?: string;
  /** Por qué se cerró (en Descartadas): la rechazaron, la retiró o se cerró la búsqueda. */
  closedReason?: ClosedReason;
  /** La primera vez que llegó a cada estado (para medir la entrevista dentro de los 60 días del envío). */
  statusAt?: Partial<Record<TrackStatus, number>>;
  /** Predicción de entrevista: la del envío y la última antes del resultado (src/lib/odds/card.ts). */
  prediction?: { atSubmission?: OddsSnapshot; latest?: OddsSnapshot };
  /** Id al azar para los eventos de calibración: no deriva del aviso ni de la persona. */
  aid?: string;
  createdAt: number;
  updatedAt: number;
};

export type TrackFit = { score: number; source: "match" | "radar" | "postulacion"; at: number };
export type TrackEligibility = { status: EligibilityLevel; note?: string };

export type ContactStatus = "pendiente" | "enviada" | "mensaje" | "respondio" | "descartado";
export type TrackContact = {
  /** Link del perfil de LinkedIn (identifica al contacto). */
  url: string;
  name: string;
  role: string;
  /** hiring_manager, recruiter o people (como los busca la extensión). */
  kind: string;
  /** La invitación que preparó la extensión, para copiarla. */
  note?: string;
  status: ContactStatus;
  at: number;
};

export const CONTACT_STATUSES: readonly { id: ContactStatus; label: string }[] = [
  { id: "pendiente", label: "Sin contactar" },
  { id: "enviada", label: "Invitación enviada" },
  { id: "mensaje", label: "Mensaje enviado" },
  { id: "respondio", label: "Respondió" },
  { id: "descartado", label: "Descartado" },
];

/** Rol de cada responsable, como lo clasifica la extensión (0.6.0+; los tres primeros son de la 0.5.x). */
export const CONTACT_KINDS: Record<string, string> = {
  hiring_manager: "Hiring manager",
  recruiter: "Recluta",
  people: "People",
  puede_referirte: "Puede referirte",
  lider_area: "Líder del área",
  jefe_directo: "Probable jefe directo",
  equipo: "Equipo",
  recruiting: "Recruiting",
  recruiting_liderazgo: "Recruiting de liderazgo",
  puede_presentarte: "Puede presentarte",
  par: "Par en el equipo",
};

export const MAX_CONTACTS = 20;
const CONTACT_RANK: Record<ContactStatus, number> = { pendiente: 0, enviada: 1, mensaje: 2, respondio: 3, descartado: 0 };

/**
 * Suma los responsables que trae la extensión a los de la tarjeta, por link de perfil. Los datos (cargo, invitación)
 * se actualizan; el estado nunca retrocede: si la persona marcó «Respondió», una búsqueda nueva no lo pisa. Descartar
 * (0.8.2) se decide en la extensión: «Descartado» y «Recuperar» siempre pasan.
 */
export function mergeContacts(prev: TrackContact[] | undefined, incoming: TrackContact[]): TrackContact[] {
  const out = [...(prev ?? [])];
  for (const c of incoming) {
    const i = out.findIndex((p) => p.url === c.url);
    if (i < 0) out.push(c);
    else {
      const descarte = c.status === "descartado" || out[i].status === "descartado";
      const keep = descarte ? out[i].status === c.status : CONTACT_RANK[out[i].status] >= CONTACT_RANK[c.status];
      out[i] = { ...out[i], ...c, note: c.note || out[i].note, status: keep ? out[i].status : c.status, at: keep ? out[i].at : c.at };
    }
  }
  return out.slice(0, MAX_CONTACTS);
}

export const STATUSES: readonly { id: TrackStatus; label: string; one: string }[] = [
  { id: "guardada", label: "Guardadas", one: "Guardada" },
  { id: "postulada", label: "Postuladas", one: "Postulada" },
  { id: "entrevista", label: "Entrevista", one: "Entrevista" },
  { id: "oferta", label: "Oferta", one: "Oferta" },
  { id: "descartada", label: "Descartadas", one: "Descartada" },
];

export const ARTIFACT_LABELS: Record<ArtifactKind, string> = {
  cv: "CV a medida",
  respuestas: "Respuestas",
  carta: "Carta",
  entrevista: "Práctica de entrevista",
  video: "Video",
  extension: "Autocompletada",
};

/** Orden del avance: una herramienta nunca hace retroceder una tarjeta (descartada queda como está). */
const RANK: Record<TrackStatus, number> = { guardada: 0, postulada: 1, entrevista: 2, oferta: 3, descartada: 4 };

export type TrackInput = {
  id?: string;
  title: string;
  company: string;
  jobUrl?: string;
  jobText?: string;
  status?: TrackStatus;
  artifact?: ArtifactKind | ArtifactKind[];
  /** Pisa el estado aunque sea "para atrás" (lo elige la persona). */
  force?: boolean;
  /** Responsables que trae la extensión: se suman a los de la tarjeta (`mergeContacts`). */
  contacts?: TrackContact[];
  /** Si no hay tarjeta con ese link, también vale una con el mismo puesto y empresa (la extensión lee LinkedIn y la tarjeta tiene el link del ATS). */
  matchByName?: boolean;
  /** Encaje medido por Match, el Radar o la postulación: reemplaza al anterior. */
  fit?: { score: number; source: TrackFit["source"] };
  eligibility?: TrackEligibility;
};

/** Id al azar para analítica (no sale de ningún dato de la persona ni del aviso). */
export function newAid(): string {
  let out = "a";
  for (let i = 0; i < 12; i++) out += Math.floor(Math.random() * 16).toString(16);
  return out;
}

const validScore = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;

/** Registra la primera vez que la tarjeta llega a un estado (sólo al pasar a él: una tarjeta vieja no inventa fechas). */
function stampStatus(prev: TrackItem["statusAt"], status: TrackStatus, now: number): TrackItem["statusAt"] {
  return prev?.[status] ? prev : { ...prev, [status]: now };
}

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** Mismo aviso aunque cambie el "#", la barra final o los parámetros de campaña. */
export function normalizeUrl(url: string): string {
  const raw = url.trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|gh_src$|ref$|source$)/i.test(k)) u.searchParams.delete(k);
    return `${u.host.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}`.toLowerCase();
  } catch {
    return raw.toLowerCase();
  }
}

function hash(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return `t${(h >>> 0).toString(16)}`;
}

export function trackId(input: Pick<TrackInput, "id" | "jobUrl" | "title" | "company">): string {
  if (input.id) return input.id;
  const url = normalizeUrl(input.jobUrl ?? "");
  return hash(url || `${fold(input.title)}|${fold(input.company)}`);
}

function read(): TrackItem[] {
  const items = load<TrackItem[]>(TRACKER_KEY);
  return Array.isArray(items) ? items : [];
}

function write(items: TrackItem[]): void {
  save(TRACKER_KEY, items);
  try {
    window.dispatchEvent(new Event(TRACKER_EVENT));
  } catch {
    // sin window (tests de servidor): no hay vista que refrescar
  }
}

/** Las tarjetas, la más reciente primero. */
export function listTracked(): TrackItem[] {
  return read().sort((a, b) => b.updatedAt - a.updatedAt);
}

function findIndex(items: TrackItem[], input: TrackInput): number {
  const id = trackId(input);
  const url = normalizeUrl(input.jobUrl ?? "");
  const key = `${fold(input.title)}|${fold(input.company)}`;
  const i = items.findIndex(
    // Una tarjeta sin link (agregada a mano) es la misma si coincide puesto y empresa, aunque ahora llegue con link.
    (it) => it.id === id || (url && normalizeUrl(it.jobUrl) === url) || (!it.jobUrl && `${fold(it.title)}|${fold(it.company)}` === key),
  );
  if (i >= 0 || !input.matchByName || !fold(input.title) || !fold(input.company)) return i;
  return items.findIndex((it) => `${fold(it.title)}|${fold(it.company)}` === key);
}

/**
 * Crea la tarjeta o suma lo nuevo a la que ya existe (mismo id, mismo link o, sin link, mismo puesto y empresa),
 * sobre una lista dada. Sin localStorage: la usa también el servidor (seguimiento desde la extensión).
 */
export function upsertInto(items: TrackItem[], input: TrackInput, now = Date.now()): { items: TrackItem[]; item: TrackItem } | null {
  if (!input.title.trim() && !input.company.trim() && !input.jobUrl?.trim()) return null;
  const kinds = input.artifact ? (Array.isArray(input.artifact) ? input.artifact : [input.artifact]) : [];
  const list = [...items];
  const i = findIndex(list, input);
  const prev = i >= 0 ? list[i] : null;

  const status: TrackStatus = !prev
    ? (input.status ?? "guardada")
    : input.status && (input.force || (prev.status !== "descartada" && RANK[input.status] > RANK[prev.status]))
      ? input.status
      : prev.status;
  const artifacts = [...(prev?.artifacts ?? [])];
  for (const kind of kinds) {
    const j = artifacts.findIndex((a) => a.kind === kind);
    if (j >= 0) artifacts[j] = { kind, at: now };
    else artifacts.push({ kind, at: now });
  }

  const fit = input.fit && validScore(input.fit.score) ? { score: Math.round(input.fit.score), source: input.fit.source, at: now } : prev?.fit;
  const eligibility = input.eligibility ?? prev?.eligibility;
  const next: TrackItem = {
    id: prev?.id ?? trackId(input),
    title: input.title.trim() || prev?.title || "",
    company: input.company.trim() || prev?.company || "",
    jobUrl: input.jobUrl?.trim() || prev?.jobUrl || "",
    jobText: input.jobText?.trim() || prev?.jobText || undefined,
    status,
    artifacts,
    notes: prev?.notes ?? "",
    ...(prev?.contacts?.length || input.contacts?.length ? { contacts: mergeContacts(prev?.contacts, input.contacts ?? []) } : {}),
    ...(prev?.marked?.length ? { marked: prev.marked } : {}),
    ...(prev?.appliedAt ? { appliedAt: prev.appliedAt } : status === "postulada" && prev?.status !== "postulada" ? { appliedAt: now } : {}),
    ...(fit ? { fit } : {}),
    ...(eligibility ? { eligibility } : {}),
    ...(prev?.referral ? { referral: prev.referral } : {}),
    ...(prev?.referral && prev.referralBy ? { referralBy: prev.referralBy } : {}),
    ...(prev?.closedReason && status === "descartada" ? { closedReason: prev.closedReason } : {}),
    ...(!prev || prev.status !== status ? { statusAt: stampStatus(prev?.statusAt, status, now) } : prev.statusAt ? { statusAt: prev.statusAt } : {}),
    ...(prev?.prediction ? { prediction: prev.prediction } : {}),
    aid: prev?.aid ?? newAid(),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
  };
  const withOdds = withPrediction(next, now);
  if (i >= 0) list[i] = withOdds;
  else list.push(withOdds);
  return { items: list, item: withOdds };
}

/** Crea la tarjeta o suma lo nuevo a la que ya existe, en este navegador. */
export function upsertTracked(input: TrackInput): TrackItem | null {
  const items = read();
  const out = upsertInto(items, input);
  if (!out) return null;
  write(out.items);
  emitOdds(items.find((it) => it.id === out.item.id) ?? null, out.item);
  return out.item;
}

/** Eventos de la estimación de entrevista (src/lib/odds/events.ts): sólo valores cerrados y números. */
function emitOdds(prev: TrackItem | null, next: TrackItem): void {
  for (const e of oddsEventsFor(prev, next)) capture(e.event, e.props);
}

function patch(id: string, fn: (it: TrackItem) => TrackItem): void {
  const items = read();
  const i = items.findIndex((it) => it.id === id);
  if (i < 0) return;
  const prev = items[i];
  const now = Date.now();
  const changed = fn(prev);
  const status = changed.status;
  const { closedReason: _reason, ...rest } = changed;
  void _reason;
  const next: TrackItem = {
    ...(status === "descartada" ? changed : rest),
    ...(status !== prev.status ? { statusAt: stampStatus(changed.statusAt, status, now) } : {}),
    aid: changed.aid ?? newAid(),
    updatedAt: now,
  };
  items[i] = withPrediction(next, now);
  write(items);
  emitOdds(prev, items[i]);
}

/** La persona mueve la tarjeta: acá sí puede ir para atrás. Al pasarla a Postulada queda la fecha. */
export function setStatus(id: string, status: TrackStatus): void {
  patch(id, (it) => ({ ...it, status, ...(status === "postulada" && !it.appliedAt ? { appliedAt: Date.now() } : {}) }));
  capture("seguimiento_estado", { estado: status });
}

/** «Ya me postulé»: la pasa a Postulada (nunca para atrás) y anota la fecha. */
export function markApplied(id: string): void {
  patch(id, (it) => ({
    ...it,
    status: it.status === "guardada" || it.status === "descartada" ? "postulada" : it.status,
    appliedAt: it.appliedAt ?? Date.now(),
  }));
  capture("seguimiento_postule", {});
}

/** Deshace «Ya me postulé» (si la tarjeta no avanzó más). */
export function unmarkApplied(id: string): void {
  patch(id, (it) => {
    const { appliedAt: _drop, ...rest } = it;
    void _drop;
    return { ...rest, status: it.status === "postulada" ? "guardada" : it.status };
  });
}

/** La persona marcó el formulario como completado (si la extensión no lo anotó sola). */
export function markFormFilled(id: string): void {
  patch(id, (it) => (it.artifacts.some((a) => a.kind === "extension") ? it : { ...it, artifacts: [...it.artifacts, { kind: "extension", at: Date.now() }] }));
}

export function setContactStatus(id: string, url: string, status: ContactStatus): void {
  patch(id, (it) => ({ ...it, contacts: (it.contacts ?? []).map((c) => (c.url === url ? { ...c, status, at: Date.now() } : c)) }));
  capture("seguimiento_contacto", { estado: status });
}

export const hasArtifact = (it: TrackItem, kind: ArtifactKind) => it.artifacts.some((a) => a.kind === kind);
/** Responsables sin los descartados (0.8.2). */
export const activeContacts = (it: TrackItem) => (it.contacts ?? []).filter((c) => c.status !== "descartado");
export const contactedCount = (it: TrackItem) => activeContacts(it).filter((c) => c.status !== "pendiente").length;

export type StepState = "hecho" | "pendiente" | "alerta";
export type ManualStep = "cv" | "responsables";
/** toggle: si la persona puede marcarlo con un clic («hacer») o desmarcar lo que marcó a mano («deshacer»). */
export type TrackStep = { id: "cv" | "enviada" | "responsables"; label: string; state: StepState; toggle?: "hacer" | "deshacer" };

const isMarked = (it: TrackItem, step: ManualStep) => !!it.marked?.includes(step);
const cvDone = (it: TrackItem) => hasArtifact(it, "cv") || isMarked(it, "cv");
export type NextAction =
  | { kind: "tool"; to: "postulacion" | "carta" | "entrevista"; label: string }
  | { kind: "aplicar"; label: string }
  | { kind: "contactar"; label: string };

/**
 * Los pasos de una postulación, como se muestran en la tarjeta: CV a medida, postulación enviada y responsables.
 * (Completar el formulario con la extensión no es un paso: es una ayuda para enviarla.) Desde Entrevista sólo los que ya pasaron.
 */
export function trackSteps(it: TrackItem): TrackStep[] {
  const sent = it.status !== "guardada";
  const n = contactedCount(it);
  const total = activeContacts(it).length;
  const late = it.status === "entrevista" || it.status === "oferta" || it.status === "descartada";
  const manual = (step: ManualStep, real: boolean): TrackStep["toggle"] => (real ? undefined : isMarked(it, step) ? "deshacer" : "hacer");
  const steps: TrackStep[] = [
    { id: "cv", label: "CV a medida", state: cvDone(it) ? "hecho" : "pendiente", toggle: manual("cv", hasArtifact(it, "cv")) },
    {
      id: "enviada",
      label: it.appliedAt && sent ? `Enviada el ${fmtShort(it.appliedAt)}` : "Postulación enviada",
      state: sent ? "hecho" : "pendiente",
      toggle: it.status === "guardada" ? "hacer" : it.status === "postulada" ? "deshacer" : undefined,
    },
    {
      id: "responsables",
      label: n > 0 ? `Responsables contactados: ${n} de ${total}` : isMarked(it, "responsables") ? "Responsables contactados" : "Responsables sin contactar",
      state: n > 0 || isMarked(it, "responsables") ? "hecho" : it.status === "postulada" ? "alerta" : "pendiente",
      toggle: manual("responsables", n > 0),
    },
  ];
  return late ? steps.filter((s) => s.state === "hecho") : steps;
}

const fmtShort = (t: number) => new Date(t).toLocaleDateString("es-AR", { day: "numeric", month: "short" });

/** La única acción que propone la tarjeta: la que toca según el estado y lo que ya se hizo. */
export function nextAction(it: TrackItem): NextAction | null {
  if (it.status === "guardada") return cvDone(it) ? { kind: "aplicar", label: "Ya me postulé" } : { kind: "tool", to: "postulacion", label: "Adaptar mi CV" };
  if (it.status === "postulada") {
    if (contactedCount(it) === 0 && !isMarked(it, "responsables")) return { kind: "contactar", label: "Contactar responsables" };
    if (!hasArtifact(it, "carta")) return { kind: "tool", to: "carta", label: "Escribir mi carta" };
    return null;
  }
  if (it.status === "entrevista") return { kind: "tool", to: "entrevista", label: "Practicar la entrevista" };
  return null;
}

/** Un clic en un paso: lo marca como hecho (o desmarca lo que se marcó a mano). «Enviada» usa «Ya me postulé». */
export function toggleStep(id: string, step: TrackStep["id"]): void {
  if (step === "enviada") {
    const it = read().find((x) => x.id === id);
    if (it?.status === "guardada") markApplied(id);
    else if (it?.status === "postulada") unmarkApplied(id);
    return;
  }
  patch(id, (it) => {
    const on = isMarked(it, step);
    const marked = on ? (it.marked ?? []).filter((x) => x !== step) : [...(it.marked ?? []), step];
    const { marked: _drop, ...rest } = it;
    void _drop;
    return marked.length ? { ...rest, marked } : rest;
  });
  capture("seguimiento_paso_manual", { paso: step });
}

/** Encaje y elegibilidad medidos después (tarjetas guardadas antes de la estimación de entrevista). */
export function setFit(id: string, data: Pick<TrackInput, "fit" | "eligibility">): void {
  const score = data.fit?.score;
  if (!data.fit || !validScore(score)) return;
  const fit = { score: Math.round(score), source: data.fit.source, at: Date.now() };
  patch(id, (it) => ({ ...it, fit, ...(data.eligibility ? { eligibility: data.eligibility } : {}) }));
}

/**
 * La persona confirma (o deshace) que alguien de la empresa la refirió. `by`: el responsable que la refirió, si lo
 * marcó desde su ficha; ese responsable queda por lo menos en «Respondió».
 */
export function setReferral(id: string, on: boolean, by?: string): void {
  patch(id, (it) => {
    const { referral: _drop, referralBy: _by, ...rest } = it;
    void _drop;
    void _by;
    if (!on) return rest;
    const contacts = by ? it.contacts?.map((c) => (c.url === by && CONTACT_RANK[c.status] < CONTACT_RANK.respondio ? { ...c, status: "respondio" as const, at: Date.now() } : c)) : it.contacts;
    return { ...rest, ...(contacts ? { contacts } : {}), referral: it.referral ?? Date.now(), ...(by ? { referralBy: by } : {}) };
  });
}

/** Por qué se cerró una postulación descartada. Repetir el mismo motivo lo quita. */
export function setClosedReason(id: string, reason: ClosedReason): void {
  patch(id, (it) => {
    const { closedReason: _drop, ...rest } = it;
    void _drop;
    return it.status === "descartada" && it.closedReason !== reason ? { ...rest, closedReason: reason } : rest;
  });
}

export function setNotes(id: string, notes: string): void {
  patch(id, (it) => ({ ...it, notes }));
}

export function removeTracked(id: string): void {
  const items = read();
  const next = items.filter((it) => it.id !== id);
  if (next.length !== items.length) write(next);
}

export function findTracked(input: Pick<TrackInput, "id" | "jobUrl" | "title" | "company">): TrackItem | null {
  const items = read();
  const i = findIndex(items, input);
  return i >= 0 ? items[i] : null;
}

/**
 * Puesto y empresa a partir del título de la página de un formulario (lo que manda la extensión).
 * Greenhouse: "Job Application for Product Manager at Acme"; Lever: "Acme - Product Manager"; si no, el título tal cual.
 */
export function jobFromPage(title: string, url: string): { title: string; company: string } {
  const t = title.replace(/\s+/g, " ").trim();
  const at = t.match(/^(?:job application for\s+)?(.+?)\s+(?:at|en|@)\s+(.+)$/i);
  if (at) return { title: at[1].trim(), company: at[2].trim() };
  const dash = t.split(/\s+[-–|]\s+/);
  if (/lever\.co/.test(url) && dash.length >= 2) return { company: dash[0], title: dash.slice(1).join(" - ") };
  let company = "";
  try {
    const u = new URL(url);
    // boards.greenhouse.io/acme/…, jobs.lever.co/acme/…, jobs.ashbyhq.com/acme/…: la empresa es la primera parte de la ruta.
    company = /greenhouse|lever|ashby|workable|recruitee|breezy/.test(u.host) ? (u.pathname.split("/")[1] ?? "") : u.host.replace(/^(www|jobs|careers|apply)\./, "").split(".")[0];
  } catch {
    // link inválido: sin empresa
  }
  return { title: t || "Postulación", company: company.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) };
}
