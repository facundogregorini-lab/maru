import { describe, expect, it } from "vitest";
import { normalizeAshby, type Board } from "@/lib/match/connectors";
import { countryIso } from "@/lib/match/countries";
import { analyzeStandalone, buildOpportunities } from "@/lib/match/inventory";
import { rankOpportunities } from "@/lib/match/ranking";
import { keepFromRadarBoard } from "@/lib/match/radarBoards";
import type { MatchPrefs } from "@/lib/match/types";
import { basePrefs, dataProfile, noInteractions } from "./match-helpers";

const NOW = new Date("2026-12-15T12:00:00Z");
const board: Board = { sourceId: "ashby", boardId: "ashby:openai", slug: "openai", company: "OpenAI", onlyEligible: true };

/** Como el aviso de OpenAI del 11/12/2026: híbrido en San Francisco y Nueva York, sin país en el texto de la ubicación. */
function job(description = "We are hiring a data analyst to build dashboards with SQL and Python for our growth team.") {
  return normalizeAshby(
    {
      id: "079ba35a-b4fa-42a3-92bb-dc31de99d9e3",
      title: "Data Analyst, Growth",
      location: "San Francisco",
      secondaryLocations: [{ location: "New York City", address: { postalAddress: { addressRegion: "New York", addressCountry: "United States", addressLocality: "New York" } } }],
      address: { postalAddress: { addressCountry: "United States", addressLocality: "San Francisco" } },
      isRemote: true,
      workplaceType: "Hybrid",
      isListed: true,
      publishedAt: "2026-12-11T16:38:48.756+00:00",
      jobUrl: "https://jobs.ashbyhq.com/openai/079ba35a-b4fa-42a3-92bb-dc31de99d9e3",
      applyUrl: "https://jobs.ashbyhq.com/openai/079ba35a-b4fa-42a3-92bb-dc31de99d9e3/application",
      descriptionPlain: description,
    } as unknown as Parameters<typeof normalizeAshby>[0],
    board,
  );
}

function rank(prefs: MatchPrefs) {
  const p = analyzeStandalone(job(), NOW.toISOString());
  const opportunities = buildOpportunities([p]);
  return rankOpportunities({ opportunities, postings: new Map([[p.key, p]]), profile: dataProfile, prefs, interactions: noInteractions, now: NOW, minScore: 0 });
}

describe("bolsas del Radar: avisos de otro país", () => {
  it("guarda el aviso con sede en Estados Unidos para quien se mudaría", () => {
    const p = job();
    expect(p.countries).toEqual(["US"]);
    expect(keepFromRadarBoard(p)).toBe(true);
  });

  it("no guarda los que exigen ciudadanía o dicen que no tramitan visa", () => {
    expect(keepFromRadarBoard(job("This role requires U.S. citizenship due to ITAR regulations."))).toBe(false);
    expect(keepFromRadarBoard(job("We are unable to sponsor visas for this position."))).toBe(false);
  });
});

describe("mudanza a un país entero", () => {
  it("«Estados Unidos» en otros lugares hace aparecer un híbrido en San Francisco, por confirmar", () => {
    const out = rank({ ...basePrefs, otrosLugares: ["Estados Unidos"] });
    const hit = out.pending.find((r) => r.title.includes("Data Analyst"));
    expect(hit).toBeDefined();
    expect(hit!.eligibilityDeclared).toBe(true);
    expect(hit!.pending.join(" ")).toContain("un lugar que aceptarías");
  });

  it("sin ese país entre los lugares, sigue oculto", () => {
    const out = rank(basePrefs);
    expect([...out.eligible, ...out.pending]).toHaveLength(0);
  });

  it("entiende los nombres en castellano y no toma siglas de dos letras como país", () => {
    expect(countryIso("EE.UU.")).toBe("US");
    expect(countryIso("Alemania")).toBe("DE");
    const out = rank({ ...basePrefs, otrosLugares: ["US"] });
    expect([...out.eligible, ...out.pending]).toHaveLength(0);
  });
});
