import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InterviewOdds, { DISCLOSURE } from "@/components/tracker/InterviewOdds";
import { funnelSummary, nextContact } from "@/components/tracker/ContactFunnel";
import { brierScore, calibrationCurve, outcomeOf, readyToRecalibrate, recordsFrom } from "@/lib/odds/calibration";
import { oddsInput, oddsView, outreachDone, withPrediction } from "@/lib/odds/card";
import { ODDS_MODEL, ODDS_MODEL_V1, ODDS_MODEL_V2, validConfig, type OddsConfig } from "@/lib/odds/config";
import { oddsEventsFor } from "@/lib/odds/events";
import { candidateFit, eligibilityFromMatch, trackFitFromMatch, trackFitFromRadar } from "@/lib/odds/fit";
import { estimate, outreachReach, plan, type OddsInput, type OutreachContact } from "@/lib/odds/model";
import type { RankedItem } from "@/lib/match/ranking";
import { TRACKER_EVENT, listTracked, markApplied, setClosedReason, setContactStatus, setFit, setReferral, setStatus, toggleStep, upsertInto, upsertTracked, type TrackItem } from "@/lib/tracker";

const base: OddsInput = { fit: 75, cvOptimized: false, outreachDone: false, referral: false, eligibility: "elegible" };
/** Los valores de referencia de la v1 (contacto sí o no). La v2 tiene su bloque más abajo. */
const p = (over: Partial<OddsInput> = {}, config: OddsConfig = ODDS_MODEL_V1) => {
  const r = estimate({ ...base, ...over }, config);
  if (!r.ok) throw new Error(r.reason);
  return r.probability;
};

describe("modelo de probabilidad de entrevista", () => {
  it("da los valores de referencia con encaje 75 y sin ajuste de elegibilidad", () => {
    expect(p()).toBeCloseTo(0.0355, 3); // CV estándar ≈ 3,5 %
    expect(p({ cvOptimized: true })).toBeCloseTo(0.0456, 3); // CV a medida ≈ 4,6 %
    expect(p({ cvOptimized: true, outreachDone: true })).toBeCloseTo(0.0711, 3); // + contacto ≈ 7,1 %
    expect(p({ fit: 70 })).toBeCloseTo(0.03, 6); // el encaje de referencia devuelve la base
  });

  it("más encaje sube la estimación, a igualdad de lo demás", () => {
    expect(p({ fit: 80 })).toBeGreaterThan(p({ fit: 75 }));
    expect(p({ fit: 40 })).toBeLessThan(p({ fit: 60 }));
    // Cada 20 puntos se duplican las odds.
    const odds = (x: number) => x / (1 - x);
    expect(odds(p({ fit: 90 })) / odds(p({ fit: 70 }))).toBeCloseTo(2, 6);
  });

  it("el CV a medida y el contacto suben la estimación, y desmarcarlos la devuelve igual", () => {
    expect(p({ cvOptimized: true })).toBeGreaterThan(p());
    expect(p({ outreachDone: true })).toBeGreaterThan(p());
    expect(p({ cvOptimized: true, outreachDone: true })).toBeGreaterThan(p({ cvOptimized: true }));
    expect(p({ cvOptimized: false, outreachDone: false })).toBe(p());
  });

  it("el referido confirmado reemplaza al contacto, no se suma", () => {
    expect(p({ referral: true, outreachDone: true })).toBe(p({ referral: true }));
    const r = estimate({ ...base, referral: true, outreachDone: true }, ODDS_MODEL_V1);
    expect(r.ok && r.factors.outreach).toBe(3);
  });

  it("sin encaje o con uno inválido no inventa una estimación", () => {
    for (const fit of [null, undefined]) expect(estimate({ ...base, fit })).toEqual({ ok: false, reason: "sin_encaje" });
    for (const fit of [NaN, Infinity, -1, 101, "75" as unknown as number]) expect(estimate({ ...base, fit })).toEqual({ ok: false, reason: "encaje_invalido" });
  });

  it("no elegible suprime; por confirmar o desconocida no cuentan como confirmada", () => {
    expect(estimate({ ...base, eligibility: "no_elegible" })).toEqual({ ok: false, reason: "no_elegible" });
    expect(p({ eligibility: "por_confirmar" })).toBeLessThan(p());
    expect(p({ eligibility: "desconocida" })).toBeLessThan(p());
    expect(p({ eligibility: "requisito_incumplido" })).toBeLessThan(p({ eligibility: "por_confirmar" }));
  });

  it("siempre queda entre 0 y 1, aun con valores extremos", () => {
    for (const fit of [0, 1, 50, 99, 100])
      for (const cvOptimized of [true, false])
        for (const referral of [true, false]) {
          const x = p({ fit, cvOptimized, referral });
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
        }
    const wild: OddsConfig = { ...ODDS_MODEL_V1, cvOddsMultiplier: 1e300, referralOddsMultiplier: 1e300 };
    const r = estimate({ ...base, fit: 100, cvOptimized: true, referral: true }, wild);
    expect(r.ok ? r.probability : 1).toBeLessThanOrEqual(1);
  });

  it("rechaza configuraciones inválidas", () => {
    expect(validConfig(ODDS_MODEL)).toBe(true);
    expect(validConfig(ODDS_MODEL_V1)).toBe(true);
    expect(validConfig({ ...ODDS_MODEL_V2, outreach: { ...ODDS_MODEL_V2.outreach!, maxOddsMultiplier: 0.5 } })).toBe(false);
    expect(validConfig({ ...ODDS_MODEL_V2, outreach: { ...ODDS_MODEL_V2.outreach!, stageWeights: { enviada: 0.1, mensaje: 1.5, respondio: 0.8 } } })).toBe(false);
    for (const bad of [{ baselineProbability: 0 }, { baselineProbability: 1 }, { fitDoublingInterval: 0 }, { cvOddsMultiplier: -1 }, { version: "V 1!" }])
      expect(estimate(base, { ...ODDS_MODEL_V1, ...bad } as OddsConfig)).toEqual({ ok: false, reason: "config_invalida" });
  });
});

describe("potencial y próxima acción (v1)", () => {
  it("antes de postular: primero el CV, con lo que suma en puntos porcentuales", () => {
    const pl = plan(base, "antes_de_postular", ODDS_MODEL_V1)!;
    expect(pl.next?.action).toBe("cv");
    expect(pl.next?.gainPp).toBeCloseTo(100 * (p({ cvOptimized: true }) - p()), 6);
    expect(pl.achievable).toBeCloseTo(p({ cvOptimized: true, outreachDone: true }), 9);
  });

  it("con el CV listo y sin enviar, la próxima es postularse aunque el contacto sume más", () => {
    const pl = plan({ ...base, cvOptimized: true }, "antes_de_postular", ODDS_MODEL_V1)!;
    expect(pl.next).toEqual({ action: "postular", gainPp: null });
    expect(pl.remaining.map((r) => r.action)).toEqual(["contacto"]);
    expect(pl.remaining[0].gainPp).toBeCloseTo(2.55, 1);
  });

  it("postularse no cambia la estimación (es condición, no multiplicador)", () => {
    const antes = plan({ ...base, cvOptimized: true }, "antes_de_postular", ODDS_MODEL_V1)!;
    const despues = plan({ ...base, cvOptimized: true }, "postulada", ODDS_MODEL_V1)!;
    expect(despues.current).toBe(antes.current);
    expect(despues.next?.action).toBe("contacto");
  });

  it("después de postular el CV ya no es una acción pendiente", () => {
    const pl = plan(base, "postulada", ODDS_MODEL_V1)!;
    expect(pl.remaining.map((r) => r.action)).toEqual(["contacto"]);
    expect(pl.achievable).toBeCloseTo(p({ outreachDone: true }), 9);
  });

  it("el potencial nunca supone un referido", () => {
    const pl = plan(base, "antes_de_postular", ODDS_MODEL_V1)!;
    expect(pl.achievable).toBeLessThan(p({ cvOptimized: true, referral: true }));
    const done = plan({ ...base, cvOptimized: true, outreachDone: true }, "postulada", ODDS_MODEL_V1)!;
    expect(done.remaining).toEqual([]);
    expect(done.achievable).toBe(done.current);
    expect(done.next).toBeNull();
  });
});

describe("contacto graduado por responsable (v2)", () => {
  const C = (role: OutreachContact["role"], stage: OutreachContact["stage"]): OutreachContact => ({ role, stage });
  const seis = (stage: OutreachContact["stage"]) => [C("decide", stage), C("decide", stage), C("recluta", stage), C("recluta", stage), C("refiere", stage), C("refiere", stage)];
  const factor = (over: Partial<OddsInput>) => {
    const r = estimate({ ...base, ...over }, ODDS_MODEL_V2);
    if (!r.ok) throw new Error(r.reason);
    return r.factors.outreach;
  };

  it("sin contactar no suma; cada etapa suma más que la anterior y quien decide más que quien refiere", () => {
    expect(factor({ contacts: seis(null) })).toBe(1);
    expect(factor({ contacts: [C("decide", "enviada")] })).toBeLessThan(factor({ contacts: [C("decide", "mensaje")] }));
    expect(factor({ contacts: [C("decide", "mensaje")] })).toBeLessThan(factor({ contacts: [C("decide", "respondio")] }));
    expect(factor({ contacts: [C("refiere", "mensaje")] })).toBeLessThan(factor({ contacts: [C("recluta", "mensaje")] }));
    expect(factor({ contacts: [C("recluta", "mensaje")] })).toBeLessThan(factor({ contacts: [C("decide", "mensaje")] }));
  });

  it("6 invitaciones quedan cerca del ×1,6 de la v1; un mensaje a cada uno, cerca de ×2,7; nunca pasa de ×3", () => {
    expect(factor({ contacts: seis("enviada") })).toBeCloseTo(1.76, 2);
    expect(factor({ contacts: seis("mensaje") })).toBeCloseTo(2.7, 1);
    expect(factor({ contacts: seis("respondio") })).toBeLessThanOrEqual(3);
  });

  it("rendimientos decrecientes: el segundo mensaje suma menos que el primero", () => {
    const uno = factor({ contacts: [C("decide", "mensaje")] }) - 1;
    const dos = factor({ contacts: [C("decide", "mensaje"), C("decide", "mensaje")] }) - 1;
    expect(dos - uno).toBeLessThan(uno);
  });

  it("marcar el paso a mano vale como un mensaje a quien decide, y el referido sigue reemplazando", () => {
    expect(outreachReach({ outreachDone: true, outreachMarked: true, contacts: [] }, ODDS_MODEL_V2)).toBeCloseTo(0.35, 9);
    expect(factor({ referral: true, contacts: seis("respondio") })).toBe(3);
  });

  it("el potencial es un mensaje a cada uno y la próxima acción nombra al responsable que más suma", () => {
    const contacts = [C("refiere", null), C("decide", "enviada"), C("recluta", "mensaje")];
    const pl = plan({ ...base, cvOptimized: true, contacts }, "postulada", ODDS_MODEL_V2)!;
    expect(pl.remaining.map((r) => r.action)).toEqual(["contacto"]);
    expect(pl.achievable).toBeCloseTo(p({ cvOptimized: true, contacts: contacts.map((c) => ({ ...c, stage: "mensaje" as const })) }, ODDS_MODEL_V2), 9);
    expect(pl.next?.contact).toEqual({ index: 1, stage: "mensaje" });
    const listo = plan({ ...base, cvOptimized: true, contacts: seis("mensaje") }, "postulada", ODDS_MODEL_V2)!;
    expect(listo.remaining).toEqual([]);
    expect(listo.next).toBeNull();
  });
});

describe("encaje de la persona", () => {
  const breakdown = {
    rol: { puntos: 32, max: 40 },
    seniority: { puntos: 20, max: 25 },
    requisitos: { puntos: 15, max: 20 },
    preferencias: { puntos: 0, max: 15 },
  };

  it("usa rol, nivel y requisitos; las preferencias no cuentan", () => {
    expect(candidateFit(breakdown)).toBe(Math.round((100 * 67) / 85));
    const conPrefs = { ...breakdown, preferencias: { puntos: 15, max: 15 } };
    expect(candidateFit(conPrefs)).toBe(candidateFit(breakdown));
  });

  it("deja afuera los requisitos sin datos y sin rol no hay encaje", () => {
    expect(candidateFit({ ...breakdown, requisitos: { puntos: 0, max: 20, conocido: false } })).toBe(Math.round((100 * 52) / 65));
    expect(candidateFit({ ...breakdown, rol: { puntos: 0, max: 40, conocido: false } })).toBeNull();
    expect(candidateFit(undefined)).toBeNull();
  });

  it("elegibilidad de Match: requisito incumplido, por confirmar y «no elegible» declarada", () => {
    expect(eligibilityFromMatch({ eligibility: { status: "elegible", evidence: [] } })).toEqual({ status: "elegible" });
    expect(eligibilityFromMatch({ eligibility: { status: "elegible", evidence: [] }, unmet: ["Pide inglés avanzado y tu CV dice básico."] }).status).toBe("requisito_incumplido");
    expect(eligibilityFromMatch({ eligibility: { status: "por_confirmar", evidence: ["Remote (sin país)"] } })).toEqual({ status: "por_confirmar", note: "Remote (sin país)" });
    expect(eligibilityFromMatch({ eligibility: { status: "no_elegible", evidence: ["US only"] }, pending: ["Declaraste poder trabajar ahí"], eligibilityDeclared: true }).status).toBe("por_confirmar");
    expect(eligibilityFromMatch({ eligibility: { status: "no_elegible", evidence: ["US only"] } })).toEqual({ status: "no_elegible", note: "US only" });
    expect(eligibilityFromMatch({})).toEqual({ status: "desconocida" });
    expect(trackFitFromMatch({ breakdown }).fit).toEqual({ score: 79, source: "match" });
  });

  it("Radar: bloqueada suprime y el encaje es experiencia y seniority", () => {
    const m = {
      score: 80,
      eligibility: "blocked" as const,
      eligibilityEvidence: ["Sólo residentes de EE. UU."],
      breakdown: [
        { id: "experiencia", known: true, score: 90, weight: 40 },
        { id: "seniority", known: true, score: 60, weight: 20 },
        { id: "ubicacion", known: true, score: 0, weight: 20 },
      ],
    };
    expect(trackFitFromRadar(m)).toEqual({ fit: { score: 80, source: "radar" }, eligibility: { status: "no_elegible", note: "Sólo residentes de EE. UU." } });
    expect(trackFitFromRadar({ ...m, score: null }).fit).toBeUndefined();
  });
});

// ---------- tarjetas del Seguimiento ----------

let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    dispatchEvent: (e: Event) => e.type === TRACKER_EVENT,
  });
});
afterEach(() => vi.unstubAllGlobals());

const job = { title: "Product Manager", company: "Acme", jobUrl: "https://boards.greenhouse.io/acme/jobs/1" };
const card = () => listTracked()[0];

describe("tarjeta: qué cuenta como hecho", () => {
  it("guardada con encaje 75: estimación condicional y sube al generar el CV con Maru", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    let v = oddsView(card());
    expect(v.kind === "estimacion" && v.conditional).toBe(true);
    expect(v.kind === "estimacion" && v.plan.current).toBeCloseTo(0.0355, 3);
    upsertTracked({ ...job, artifact: ["cv", "respuestas"] });
    v = oddsView(card());
    expect(v.kind === "estimacion" && v.plan.current).toBeCloseTo(0.0456, 3);
    expect(card().fit?.score).toBe(75); // el CV no cambia el encaje
  });

  it("marcar el CV a mano no suma, y no se vuelve a proponer", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    toggleStep(card().id, "cv");
    const v = oddsView(card());
    expect(v.kind === "estimacion" && v.plan.current).toBeCloseTo(0.0355, 3);
    expect(v.kind === "estimacion" && v.cvManual).toBe(true);
    expect(v.kind === "estimacion" && v.plan.next?.action).toBe("postular");
  });

  it("encontrar contactos no es contactar; cada etapa con un responsable suma, y desmarcar lo revierte", () => {
    upsertTracked({
      ...job,
      artifact: "cv",
      fit: { score: 75, source: "match" },
      eligibility: { status: "elegible" },
      contacts: [
        { url: "https://linkedin.com/in/a", name: "A", role: "Recruiter", kind: "recruiter", status: "pendiente", at: 1 },
        { url: "https://linkedin.com/in/b", name: "B", role: "Analyst", kind: "par", status: "mensaje", at: 1 },
      ],
    });
    markApplied(card().id);
    expect(outreachDone(card())).toBe(false);
    const before = oddsView(card());
    // El par con mensaje ya suma algo en la v2, aunque no cuente como contacto confirmado.
    expect(before.kind === "estimacion" && before.plan.current).toBeGreaterThan(0.0456);
    setContactStatus(card().id, "https://linkedin.com/in/a", "enviada");
    expect(outreachDone(card())).toBe(true);
    const after = oddsView(card());
    expect(after.kind === "estimacion" && before.kind === "estimacion" && after.plan.current > before.plan.current).toBe(true);
    expect(after.kind === "estimacion" && after.nextContact).toEqual({ name: "A", stage: "mensaje" });
    // El botón a LinkedIn de la tarjeta apunta al mismo responsable que nombra la estimación.
    expect(nextContact(card())).toMatchObject({ c: { name: "A" }, stage: "mensaje" });
    expect(card().prediction?.latest?.alc).toBeGreaterThan(0);
    setContactStatus(card().id, "https://linkedin.com/in/a", "pendiente");
    expect(oddsView(card())).toEqual(before);
  });

  it("postularse no duplica la probabilidad y deja la foto del envío", () => {
    upsertTracked({ ...job, artifact: "cv", fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    const antes = oddsView(card());
    markApplied(card().id);
    const despues = oddsView(card());
    expect(antes.kind === "estimacion" && despues.kind === "estimacion" && despues.plan.current).toBe(antes.kind === "estimacion" && antes.plan.current);
    expect(despues.kind === "estimacion" && despues.conditional).toBe(false);
    expect(card().prediction?.atSubmission?.p).toBeCloseTo(0.0456, 3);
    expect(card().prediction?.atSubmission?.estado).toBe("postulada");
  });

  it("«Te refirió» desde la ficha marca el referido y deja a ese responsable por lo menos en «Respondió»", () => {
    const url = "https://linkedin.com/in/r";
    upsertTracked({ ...job, artifact: "cv", fit: { score: 75, source: "match" }, eligibility: { status: "elegible" }, contacts: [{ url, name: "R", role: "PMM", kind: "puede_referirte", status: "mensaje", at: 1 }] });
    markApplied(card().id);
    setReferral(card().id, true, url);
    expect(card().referralBy).toBe(url);
    expect(card().contacts?.[0].status).toBe("respondio");
    expect(funnelSummary(card())).toBe("1 invitación · 1 mensaje · 1 respuesta");
    const v = oddsView(card());
    expect(v.kind === "estimacion" && v.outreachFactor).toBe(3);
    setReferral(card().id, false);
    expect(card().referralBy).toBeUndefined();
  });

  it("el referido confirmado reemplaza al contacto en la tarjeta", () => {
    upsertTracked({ ...job, artifact: "cv", fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    toggleStep(card().id, "responsables");
    setReferral(card().id, true);
    expect(oddsInput(card())).toMatchObject({ outreachDone: true, referral: true });
    const v = oddsView(card());
    expect(v.kind === "estimacion" && v.plan.current).toBeCloseTo(p({ cvOptimized: true, referral: true }), 9);
    setReferral(card().id, false);
    expect(card().referral).toBeUndefined();
  });

  it("sin encaje muestra «sin estimar»; no elegible, la suprime", () => {
    upsertTracked(job);
    expect(oddsView(card())).toEqual({ kind: "sin_estimacion", reason: "sin_encaje" });
    upsertTracked({ ...job, fit: { score: 80, source: "radar" }, eligibility: { status: "no_elegible", note: "Sólo EE. UU." } });
    expect(oddsView(card())).toEqual({ kind: "suprimida", note: "Sólo EE. UU." });
    expect(card().prediction?.latest).toBeUndefined();
  });

  it("un encaje inválido que llega de afuera no se guarda", () => {
    upsertTracked({ ...job, fit: { score: 140, source: "match" } });
    expect(card().fit).toBeUndefined();
  });

  it("con entrevista u oferta no hay predicción, y la foto queda congelada", () => {
    upsertTracked({ ...job, artifact: "cv", fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    markApplied(card().id);
    setStatus(card().id, "entrevista");
    const frozen = card().prediction;
    expect(oddsView(card())).toEqual({ kind: "entrevista" });
    toggleStep(card().id, "responsables"); // algo que pasa después del resultado
    expect(card().prediction).toEqual(frozen);
    setStatus(card().id, "oferta");
    expect(oddsView(card())).toEqual({ kind: "oferta" });
    const html = renderToStaticMarkup(createElement(InterviewOdds, { it: card() }));
    expect(html).toContain("Llegó una oferta");
    expect(html).not.toContain("Prob. de entrevista");
  });

  it("descartada: se anota el motivo y se borra al volver a moverla", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" } });
    setStatus(card().id, "descartada");
    setClosedReason(card().id, "rechazada");
    expect(oddsView(card())).toEqual({ kind: "cerrada", reason: "rechazada" });
    setStatus(card().id, "guardada");
    expect(card().closedReason).toBeUndefined();
  });

  it("las fechas de estado se registran sólo al pasar a ese estado", () => {
    const old: TrackItem = { id: "x", title: "PM", company: "Acme", jobUrl: "", status: "entrevista", artifacts: [], notes: "", createdAt: 1, updatedAt: 1 };
    const out = upsertInto([old], { id: "x", title: "PM", company: "Acme", artifact: "entrevista" }, 1000)!;
    expect(out.item.statusAt?.entrevista).toBeUndefined();
  });
});

describe("módulo en la tarjeta", () => {
  it("muestra estimación, potencial, barra con denominador, próxima acción y la aclaración", () => {
    upsertTracked({ ...job, artifact: "cv", fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    markApplied(card().id);
    const html = renderToStaticMarkup(createElement(InterviewOdds, { it: card() }));
    expect(html).toContain("~<span");
    expect(html).toContain("4,6%");
    expect(html).toContain("Potencial: ");
    expect(html).toContain("7,5%");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("4,6% de un potencial de 7,5%");
    expect(html).toContain("+3,0 puntos si contactás a quien decide");
    expect(DISCLOSURE).toBe("Estimación orientativa basada en tu encaje profesional, las acciones completadas y benchmarks de recruiting. No garantiza una entrevista.");
  });

  it("antes de postular aclara que es condicional", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" }, eligibility: { status: "por_confirmar", note: "Remote sin país" } });
    const html = renderToStaticMarkup(createElement(InterviewOdds, { it: card() }));
    expect(html).toContain("si te postulás");
    expect(html).toContain("Elegibilidad por confirmar");
  });
});

describe("eventos y calibración", () => {
  it("los eventos llevan versión y números, nunca puesto, empresa, link ni notas", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    const prev = card();
    upsertTracked({ ...job, artifact: "cv" });
    const evs = oddsEventsFor(prev, card());
    expect(evs.map((e) => e.event)).toEqual(["prob_cv_completado", "prob_estimacion_actualizada"]);
    for (const e of evs) {
      expect(e.props.modelo).toBe("entrevista_v2");
      expect(e.props.alcance).toBe(0);
      expect(e.props.app).toMatch(/^a[0-9a-f]{12}$/);
      const text = JSON.stringify(e.props);
      for (const secret of ["Acme", "Product Manager", "greenhouse"]) expect(text).not.toContain(secret);
    }
    const created = oddsEventsFor(null, card()).map((e) => e.event);
    expect(created).toContain("prob_busqueda_guardada");
    expect(created).toContain("prob_encaje_medido");
  });

  it("entrevista dentro de 60 días del envío es positiva; pendiente no es fracaso; retirada se excluye", () => {
    const DAY = 86_400_000;
    const snap = { v: "entrevista_v1", at: 0, p: 0.05, fit: 75, cv: true, contacto: false, referido: false, elig: "elegible" as const, estado: "postulada" as const };
    const mk = (over: Partial<TrackItem>): TrackItem => ({ id: "x", title: "", company: "", jobUrl: "", status: "postulada", artifacts: [], notes: "", createdAt: 0, updatedAt: 0, appliedAt: 0, prediction: { atSubmission: snap }, ...over });
    expect(outcomeOf(mk({ status: "entrevista", statusAt: { entrevista: 10 * DAY } }), 100 * DAY).label).toBe("entrevista");
    expect(outcomeOf(mk({ status: "entrevista", statusAt: { entrevista: 70 * DAY } }), 100 * DAY).label).toBe("sin_entrevista");
    expect(outcomeOf(mk({}), 30 * DAY).label).toBe("pendiente");
    expect(outcomeOf(mk({}), 61 * DAY).label).toBe("sin_entrevista");
    expect(outcomeOf(mk({ status: "descartada", closedReason: "rechazada" }), 5 * DAY).label).toBe("sin_entrevista");
    expect(outcomeOf(mk({ status: "descartada", closedReason: "retirada" }), 5 * DAY).label).toBe("excluida");
    expect(outcomeOf(mk({ appliedAt: undefined }), 5 * DAY).label).toBe("excluida");
    const recs = recordsFrom([mk({ status: "entrevista", statusAt: { entrevista: DAY } }), mk({}), mk({ status: "descartada" })], 10 * DAY);
    expect(recs.map((r) => r.y)).toEqual([1, 0]);
  });

  it("Brier y curva de calibración", () => {
    const recs = [
      { p: 0.05, y: 0 as const },
      { p: 0.05, y: 1 as const },
      { p: 0.5, y: 1 as const },
    ];
    expect(brierScore(recs)).toBeCloseTo((0.0025 + 0.9025 + 0.25) / 3, 9);
    expect(brierScore([])).toBeNull();
    const curve = calibrationCurve(recs);
    expect(curve[0]).toMatchObject({ n: 2, observedRate: 0.5 });
    expect(readyToRecalibrate(recs)).toBe(false);
  });

  it("withPrediction no cambia una tarjeta sin cambios", () => {
    upsertTracked({ ...job, fit: { score: 75, source: "match" } });
    const c = card();
    expect(withPrediction(c, Date.now() + 5000)).toBe(c);
  });
});

describe("encaje de tarjetas guardadas antes de la estimación", () => {
  const mk = (over: Partial<TrackItem>): TrackItem => ({ id: "abc123def", title: "Head of Growth", company: "ARQ", jobUrl: "", status: "guardada", artifacts: [], notes: "", createdAt: 0, updatedAt: 0, ...over });

  it("busca las activas sin encaje y sin intento reciente, tengan o no id del inventario", async () => {
    const { pendingFit, RETRY_MS } = await import("@/lib/odds/backfill");
    const items = [
      mk({}),
      mk({ id: "t1a2b3c4" }), // link pegado: id con hash, no del inventario
      mk({ id: "def456abc", fit: { score: 70, source: "match", at: 0 } }),
      mk({ id: "aaa111bbb", status: "entrevista" }),
      mk({ id: "ccc222ddd" }),
      mk({ id: "eee333fff" }),
    ];
    const attempts = { ccc222ddd: { at: 1000, found: false }, eee333fff: { at: 1000, found: true } };
    expect(pendingFit(items, attempts, 2000).map((i) => i.id)).toEqual(["abc123def", "t1a2b3c4"]);
    expect(pendingFit(items, attempts, 2000 + RETRY_MS).map((i) => i.id)).toEqual(["abc123def", "t1a2b3c4", "ccc222ddd"]);
  });

  it("une por id y, si el inventario agrupó copias, por puesto y empresa", async () => {
    const { matchBack } = await import("@/lib/odds/backfill");
    const saved = [{ id: "abc123def", title: "x", company: "y" }, { id: "999999aaa", title: "Head of Growth – Argentina", company: "ARQ" }] as RankedItem[];
    const cards = [mk({}), mk({ id: "123456abc", title: "Head of Growth – Argentina", company: "arq" }), mk({ id: "fff000fff", title: "Otro", company: "Z" })];
    const m = matchBack(cards, saved);
    expect(m.get("abc123def")?.id).toBe("abc123def");
    expect(m.get("123456abc")?.id).toBe("999999aaa");
    expect(m.has("fff000fff")).toBe(false);
  });

  it("explica por qué no hay estimación", async () => {
    const { hintFor } = await import("@/lib/odds/backfill");
    const st = { hasProfile: true, running: false, attempts: {} };
    expect(hintFor(mk({}), st)).toBeUndefined();
    expect(hintFor(mk({}), { ...st, hasProfile: false, attempts: { abc123def: { at: 1, found: false } } })).toBe("sin_perfil");
    expect(hintFor(mk({}), { ...st, attempts: { abc123def: { at: 1, found: false } } })).toBe("no_esta");
    expect(hintFor(mk({}), { ...st, running: true })).toBe("midiendo");
    expect(hintFor(mk({ fit: { score: 70, source: "match", at: 0 } }), st)).toBeUndefined();
  });

  it("encuentra la tarjeta por link o por puesto y empresa, en Match o en el Radar", async () => {
    const { findFit } = await import("@/lib/odds/backfill");
    const bd = { rol: { puntos: 32, max: 40, razon: "" }, seniority: { puntos: 20, max: 25, razon: "" }, requisitos: { puntos: 15, max: 20, razon: "" }, preferencias: { puntos: 0, max: 15, razon: "" } };
    const m = { id: "999999aaa", title: "Head of Performance Marketing", company: "OpenAI", breakdown: bd, eligibility: { status: "elegible", evidence: [] }, sources: [{ url: "https://jobs.ashbyhq.com/openai/123", applyUrl: "" }] } as unknown as RankedItem;
    const radarJob = { url: "https://arq.com/careers/head-growth", title: "Head of Growth - Argentina", companyName: "ARQ", match: { score: 70, eligibility: "eligible" as const, eligibilityEvidence: [], breakdown: [{ id: "experiencia", known: true, score: 72, weight: 40 }] } };
    const src = { saved: new Map(), match: [m], radar: [radarJob] };
    // Por link (aunque cambie el formato) y sin id del inventario.
    expect(findFit(mk({ id: "t9", title: "Otro título", company: "X", jobUrl: "https://jobs.ashbyhq.com/openai/123/?utm_source=li" }), src)?.fit).toEqual({ score: 79, source: "match" });
    // Por puesto y empresa en el Radar.
    expect(findFit(mk({ id: "t8", title: "Head of Growth - Argentina", company: "arq" }), src)?.fit).toEqual({ score: 72, source: "radar" });
    expect(findFit(mk({ id: "t7", title: "Nada", company: "Nadie" }), src)).toBeNull();
  });

  it("setFit guarda el encaje medido y la estimación aparece", () => {
    upsertTracked({ ...job, id: "abc123def" });
    expect(oddsView(card()).kind).toBe("sin_estimacion");
    setFit("abc123def", { fit: { score: 75, source: "match" }, eligibility: { status: "elegible" } });
    const v = oddsView(card());
    expect(v.kind === "estimacion" && v.plan.current).toBeCloseTo(0.0355, 3);
    setFit("abc123def", { fit: { score: NaN, source: "match" } });
    expect(card().fit?.score).toBe(75);
  });
});
