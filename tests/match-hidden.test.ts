import { describe, expect, it } from "vitest";
import { isHiddenOpportunity } from "@/lib/match/hidden";
import { rankOpportunities } from "@/lib/match/ranking";
import type { StoredPosting } from "@/lib/match/types";
import { EVAL_CASES, EVAL_NOW, evalInventory } from "./match-eval-cases";

const post = (sourceId: string, sourceUrl = "https://boards.greenhouse.io/acme/jobs/1", applyUrl = "") => ({ sourceId, sourceUrl, applyUrl }) as StoredPosting;
describe("oportunidades ocultas: qué cuenta como no publicada en LinkedIn", () => {
  it("sólo el ATS de la empresa es oculta", () => {
    expect(isHiddenOpportunity([post("greenhouse")])).toBe(true);
    expect(isHiddenOpportunity([post("lever"), post("fantastic_ats", "https://acme.wd1.myworkdayjobs.com/x")])).toBe(true);
  });

  it("si alguna publicación es de LinkedIn o de un portal, no", () => {
    expect(isHiddenOpportunity([post("greenhouse"), post("apify-linkedin", "https://www.linkedin.com/jobs/view/1234567")])).toBe(false);
    expect(isHiddenOpportunity([post("fantastic_jb", "https://ar.linkedin.com/jobs/view/1234567")])).toBe(false);
    expect(isHiddenOpportunity([post("greenhouse"), post("remotive", "https://remotive.com/x")])).toBe(false);
    expect(isHiddenOpportunity([post("usuario", "maru:usuario:1")])).toBe(false);
    expect(isHiddenOpportunity([])).toBe(false);
  });

  it("un ATS que redirige la postulación a LinkedIn no es oculta", () => {
    expect(isHiddenOpportunity([post("fantastic_ats", "https://acme.com/jobs/1", "https://www.linkedin.com/jobs/view/1234567")])).toBe(false);
  });
});

describe("directo de la empresa: un solo ranking para todos", () => {
  it("las lista en el mismo orden que el resto y las marca", () => {
    const { opportunities, postings } = evalInventory();
    const map = new Map(postings.map((p) => [p.key, p]));
    const leader = EVAL_CASES[0];
    const r = rankOpportunities({ opportunities, postings: map, profile: leader.profile, prefs: leader.prefs, interactions: { saved: [], discarded: [] }, now: EVAL_NOW });
    expect([...r.eligible, ...r.pending].some((i) => i.hidden)).toBe(true);
    expect("hiddenPool" in r).toBe(false);
    expect("hidden" in r.counts).toBe(false);
  });
});
