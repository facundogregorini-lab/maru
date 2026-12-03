import { describe, expect, it } from "vitest";
import { newSince } from "@/lib/alertsHub";
import { alertCandidates } from "@/lib/radar/notify";
import { defaultSettings } from "@/lib/radar/settings";
import type { DetectedJob } from "@/lib/radar/service";
const at = (iso: string, score: number, id: string) => ({ id, score, firstSeenAt: iso, publishedAt: null });

describe("bandeja de Alertas", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  const items = [at("2026-12-03T10:00:00Z", 90, "hoy"), at("2026-12-02T10:00:00Z", 85, "ayer"), at("2026-11-20T10:00:00Z", 95, "vieja"), at("2026-12-03T11:00:00Z", 70, "baja")];

  it("muestra lo nuevo desde la última visita con el puntaje mínimo", () => {
    expect(newSince(items, "2026-12-03T00:00:00Z", 80, now).map((i) => i.id)).toEqual(["hoy"]);
  });

  it("la primera vez cuenta la última semana", () => {
    expect(newSince(items, null, 80, now).map((i) => i.id)).toEqual(["hoy", "ayer"]);
  });
});


describe("alertas inmediatas del Radar por prioridad", () => {
  const job = (id: string, priority: "P1" | "P2" | "P3") =>
    ({ id, priority, match: { score: 90, eligibility: "eligible", rejected: null, stale: false, disposition: null } }) as unknown as DetectedJob;
  const jobs = [job("a", "P1"), job("b", "P2"), job("c", "P3")];
  const base = { ...defaultSettings(), enabled: true };

  it("sin elegir prioridades avisa sólo de P1, como antes", () => {
    expect(alertCandidates(jobs, { ...base, instantAlerts: { enabled: true, threshold: 85 } }).map((j) => j.id)).toEqual(["a"]);
  });

  it("avisa de las prioridades elegidas", () => {
    expect(alertCandidates(jobs, { ...base, instantAlerts: { enabled: true, threshold: 85, priorities: ["P2", "P3"] } }).map((j) => j.id)).toEqual(["b", "c"]);
  });
});
