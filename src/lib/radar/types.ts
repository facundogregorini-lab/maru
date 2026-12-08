/**
 * Modelo de datos de Radar laboral (esquema v1, ver docs/radar/ADR-001-persistencia.md).
 * Catálogo y fuentes son globales; seguimiento, ajustes, vacantes del piloto e importaciones son de cada persona.
 */

export type Priority = "P1" | "P2" | "P3";
export const PRIORITIES: readonly Priority[] = ["P1", "P2", "P3"];

/** Cómo se identificó la empresa: por dominio (declarado en una fuente) o por un slug del nombre (provisoria). */
export type IdentityKind = "dominio" | "provisoria";

export type Company = {
  /** `d:<dominio>` o `s:<slug>`. */
  id: string;
  identity: IdentityKind;
  canonicalDomain: string | null;
  /** false hasta que la sesión de fuentes compruebe el dominio. */
  domainVerified: boolean;
  slug: string;
  name: string;
  aliases: string[];
  description: string;
  headquarters: string;
  stage: string;
  employeeBand: string;
  /** Áreas laborales sugeridas en el Sheet. */
  suggestedAreas: string[];
  /** Etiquetas sectoriales del catálogo (IA, Space, Tech Startups…). */
  industries: string[];
  /** LatAm, Global o vacío si no se sabe. */
  region: string;
  /** Ranking regional por sector, tal como venía en el Sheet. */
  rankings: { industry: string; region: string; rank: string }[];
  /** Referencias de las fuentes del Sheet (texto o links). */
  references: string[];
  /** De dónde salieron los metadatos y cuándo. */
  metadataSource: { label: string; at: string } | null;
  /** Campos completados por IA que no se pudieron comprobar en una fuente (se muestran «estimado por IA»). */
  estimated?: string[];
  /** Qué tan probable es que tramite visa, estimado desde una fuente pública (siempre «estimado»). */
  sponsorship?: SponsorshipInfo;
  createdAt: string;
  updatedAt: string;
};

/* ---------- Visa tramitada por la empresa (01/12/2026) ---------- */

export type SponsorshipLikelihood = "alta" | "media" | "baja" | "desconocida";
/** Dato de la empresa: lo cargó la persona («manual») o sale de una fuente pública («estimado»). */
export type SponsorshipInfo = { likelihood: SponsorshipLikelihood; source: "manual" | "estimado"; evidence: string; at: string };
/** Lo que dice el aviso sobre visa: la tramitan, no la tramitan, exige ser U.S. person (ITAR/EAR) o no dice nada. */
export type VisaSignal = "sponsorship_offered" | "sponsorship_excluded" | "us_person_required" | "unknown";
/** Resultado de la vía con visa para un aviso: elegible (la tramitan o es probable), descartado o a verificar. */
export type VisaVerdict = { status: "offered" | "probable" | "excluded" | "us_person" | "unknown"; evidence: string; key: string };

/** careers = página propia sin ATS reconocido (todavía sin resolver); jsonld = la página publica JobPosting. */
export type SourceProvider = "greenhouse" | "lever" | "ashby" | "workable" | "smartrecruiters" | "teamtailor" | "recruitee" | "personio" | "bamboohr" | "workday" | "googlecareers" | "jsonld" | "embedded" | "careers";
/**
 * pending: registrada, sin revisar. success: snapshot completo con vacantes. verified_empty: completo y sin vacantes.
 * partial: se leyó, pero incompleto o sospechoso (nunca cierra vacantes). error: falló la última vez. manual: no se puede leer sola.
 */
export type SourceStatus = "pending" | "success" | "verified_empty" | "partial" | "error" | "manual";
export const SOURCE_STATUSES: readonly SourceStatus[] = ["pending", "success", "verified_empty", "partial", "error", "manual"];

export type CompanySource = {
  id: string;
  companyId: string;
  provider: SourceProvider;
  careersUrl: string;
  externalBoardId: string | null;
  /** Región del ATS (Greenhouse y Lever tienen instancia EU). */
  region?: "us" | "eu";
  /** URL que se lee para JSON-LD (después de redirecciones). */
  resolvedUrl?: string | null;
  status: SourceStatus;
  /** Motivo corto del estado (sanitizado, sin datos de personas). */
  statusNote?: string;
  /** "Estado del enlace" del Sheet, tal cual. */
  declaredStatus: string;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  /** Última resolución de ATS/board. */
  resolvedAt?: string | null;
  nextDueAt: string | null;
  failureCount: number;
  /** Vacantes abiertas según la última lectura (para la tabla, sin leer el índice). */
  openJobs?: number;
  createdAt: string;
};

export type TargetStatus = "activa" | "archivada";

export type TargetCompany = {
  companyId: string;
  /** null = por clasificar. */
  priority: Priority | null;
  /** Orden manual dentro de la prioridad (menor primero). */
  position: number;
  notes: string;
  status: TargetStatus;
  /** Etiquetas personales (además de las del catálogo). */
  tags: string[];
  /** Qué tan probable es que la empresa tramite visa, según la persona (pesa más que el estimado). */
  sponsorship?: SponsorshipInfo;
  origin: "importacion" | "manual" | "catalogo";
  createdAt: string;
  updatedAt: string;
};

/** Sectores de la persona: los que creó (aunque todavía no tengan empresas) y los que ocultó. */
export type SectorPrefs = { custom: string[]; hidden: string[] };
export type TargetsDoc = { items: Record<string, TargetCompany>; updatedAt: number; sectors?: SectorPrefs };

export type Frequency = "diaria" | "semanal" | "mensual" | "pausada";
export const FREQUENCIES: readonly Frequency[] = ["diaria", "semanal", "mensual", "pausada"];

export type MatchWeights = {
  experiencia: number;
  seniority: number;
  ubicacion: number;
  compensacion: number;
  interes: number;
};

export type RadarSettings = {
  enabled: boolean;
  frequencies: Record<Priority, Frequency>;
  timezone: string;
  digest: { enabled: boolean; day: number; time: string };
  /** `priorities`: de qué empresas avisa al instante (sin el campo, sólo P1, como antes). */
  instantAlerts: { enabled: boolean; threshold: number; priorities?: Priority[] };
  channels: { inApp: boolean; email: boolean };
  weights: MatchWeights;
  /** Lo que la persona declara para la elegibilidad. Nunca se infiere nacionalidad ni permiso de trabajo. */
  eligibility: RadarEligibilityPrefs;
  updatedAt: string | null;
};

export type RadarEligibilityPrefs = {
  /** Países (ISO-2) o "EU" donde puede trabajar legalmente. Vacío = no lo declaró. */
  authorizedCountries: string[];
  relocation: "si" | "no" | "a_conversar";
  remote: "solo_remoto" | "remoto_o_hibrido" | "cualquiera";
  /** País donde vive (ISO-2), declarado. null = no lo dijo (se usa el país de Match si lo cargó). */
  homeCountry?: string | null;
  /** Mínimo bruto mensual en USD; null = no lo declaró. */
  minMonthlyUsd: number | null;
  /** «Aceptaría mudarme con visa tramitada por la empresa»: no, sólo para P1 o para P1 y P2. */
  visaSponsorship?: "no" | "p1" | "p1_p2";
  /** Países donde aplica la visa (ISO-2). Por defecto, EE. UU., Canadá y Reino Unido. */
  visaCountries?: string[];
};

/** Vacante histórica del piloto (sección JOB OPENINGS · PILOTO). Sin vigencia verificada. */
export type PilotJob = {
  id: string;
  companyId: string | null;
  company: string;
  title: string;
  location: string;
  priority: string;
  /** Score editorial del Sheet. No es el match de Radar ni una probabilidad. */
  editorialScore: number | null;
  fsgp: string;
  reasons: string;
  barriers: string;
  url: string;
  evidence: string;
  date: string;
  action: string;
  industry: string;
  importedAt: string;
};

export type ImportRun = {
  id: string;
  at: string;
  fileName: string;
  companiesCreated: number;
  companiesUpdated: number;
  targetsCreated: number;
  targetsKept: number;
  pilotJobs: number;
  ignoredRows: number;
  errors: number;
};

/** Una fila de "Mis empresas": el seguimiento con su empresa y fuentes. */
export type TargetView = { target: TargetCompany; company: Company; sources: CompanySource[] };

/* ---------- Vacantes detectadas (globales por fuente) ---------- */

export type RemoteType = "remoto" | "hibrido" | "presencial" | "desconocido";
export type JobStatus = "open" | "closed";
export type JobEvent = { at: string; event: "opened" | "modified" | "closed" | "reopened"; reason?: string };

export type JobOpening = {
  /** `${sourceId}:${externalJobId}` (hash corto). */
  id: string;
  companyId: string;
  sourceId: string;
  externalJobId: string;
  /** Link oficial del aviso, tal cual (https). */
  url: string;
  /** Para detectar el mismo aviso en otra fuente (minúsculas, sin utm). */
  canonicalUrl: string;
  title: string;
  location: string;
  remoteType: RemoteType;
  department: string;
  contentHash: string;
  /** Fecha que publica la fuente; null si no la da. No es la primera detección. */
  publishedAt: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
  status: JobStatus;
  closedAt: string | null;
  closedReason: string | null;
  /** Snapshots completos y exitosos seguidos sin esta vacante. */
  missedCompleteSnapshots: number;
  history: JobEvent[];
};

/** Índice de vacantes de una fuente (sin descripciones; esas van aparte). */
export type SourceJobsDoc = {
  sourceId: string;
  jobs: Record<string, JobOpening>;
  updatedAt: number;
  /** Caída brusca vista una vez: si la próxima lectura completa la repite, se da por confirmada. */
  pendingDrop?: { count: number; at: string } | null;
};

export type RunTrigger = "manual" | "script" | "worker";
export type RunItemStatus = SourceStatus | "skipped" | "locked";

export type MonitoringRunItem = {
  sourceId: string;
  companyId: string;
  provider: SourceProvider;
  attempts: number;
  status: RunItemStatus;
  /** true si el snapshot vino entero (todas las páginas). */
  complete: boolean;
  received: number;
  created: number;
  modified: number;
  closed: number;
  reopened: number;
  error: string | null;
  durationMs: number;
};

export type MonitoringRun = {
  id: string;
  trigger: RunTrigger;
  startedAt: string;
  finishedAt: string | null;
  status: "completa" | "parcial" | "con_errores";
  budgetMs: number;
  items: MonitoringRunItem[];
  totals: { sources: number; ok: number; errors: number; skipped: number; created: number; modified: number; closed: number; reopened: number };
};

/* ---------- Match de rol (radar-match, ver docs/radar/ADR-002-match.md) ---------- */

export type CriterionId = "experiencia" | "seniority" | "ubicacion" | "compensacion" | "interes";
export type Criterion = { id: CriterionId; known: boolean; score: number | null; weight: number; evidence: string[] };
export type EligibilityStatus = "eligible" | "needs_verification" | "blocked";
export type MustHave = { text: string; status: "cumple" | "no_cumple" | "desconocido" };

export type RadarMatch = {
  jobId: string;
  /** null = sin evaluar todavía. */
  score: number | null;
  coverage: number;
  confidence: "alta" | "media" | "baja";
  eligibility: EligibilityStatus;
  eligibilityEvidence: string[];
  /** Las reglas la dejaron afuera (función distinta, nivel fuera de rango): no se recomienda. */
  rejected: string | null;
  breakdown: Criterion[];
  method: "ia" | "reglas";
  mainReason: string;
  mainBarrier: string;
  strengths: string[];
  gaps: string[];
  mustHaves: MustHave[];
  unknowns: string[];
  nextStep: string;
  scoringVersion: string;
  profileHash: string;
  jobHash: string;
  evaluatedAt: string;
  /** El resultado es de un perfil o un aviso anterior: falta re-evaluar. */
  stale: boolean;
  /** Preferencia personal: descartar no borra la vacante global. */
  /** «kept»: la rescató del corte («Esto sí me interesa») y queda entre las relevantes. */
  disposition: "dismissed" | "kept" | null;
  /** Vía con visa (sólo si la persona la aceptó para la prioridad de la empresa y no tiene permiso en el país). */
  visa?: VisaVerdict | null;
  dispositionAt: string | null;
};

export type MatchesDoc = { companyId: string; items: Record<string, RadarMatch>; updatedAt: number };

/* ---------- Notificaciones (sesión 4) ---------- */

export type NotificationKind = "alert" | "digest";
export type RadarNotification = {
  id: string;
  kind: NotificationKind;
  at: string;
  title: string;
  body: string;
  jobIds: string[];
  read: boolean;
};
export type NotificationsDoc = { items: RadarNotification[]; updatedAt: number };

export type OutboxItem = {
  /** Clave idempotente: `${uid}|${jobId}|alert` o `${uid}|digest|${semana}`. */
  key: string;
  kind: NotificationKind;
  channel: "in_app" | "email";
  status: "pending" | "sent" | "cancelled" | "failed";
  attempts: number;
  jobIds: string[];
  createdAt: string;
  sentAt: string | null;
};
export type OutboxDoc = { items: Record<string, OutboxItem>; updatedAt: number };

export type DiscoveryDoc = {
  /** Empresas rechazadas («No me interesa»): no se vuelven a sugerir. */
  rejected: Record<string, string>;
  accepted: Record<string, { priority: Priority; at: string }>;
  /** Sugerencias de la semana (estables durante la semana ISO). */
  week: string | null;
  suggestions: string[];
};
