import { describe, expect, it } from "vitest";
import type { Board, BoardFetch } from "@/lib/match/connectors";
import { emptyInventory } from "@/lib/match/inventory";
import { entryFromRadarSource, radarBoardsFrom } from "@/lib/match/radarBoards";
import { runSync, type SyncState } from "@/lib/match/sync";
import type { Inventory, NormalizedPosting } from "@/lib/match/types";
import type { CompanySource } from "@/lib/radar/types";

const source = (over: Partial<CompanySource>): CompanySource => ({
  id: "src", companyId: "d:acme.com", provider: "greenhouse", careersUrl: "", externalBoardId: "acme", status: "success",
  declaredStatus: "", lastAttemptAt: null, lastSuccessAt: null, nextDueAt: null, failureCount: 0, createdAt: "2026-12-01T00:00:00Z", ...over,
});

const posting = (id: string, location: string, workplace: "remoto" | "presencial"): NormalizedPosting => ({
  sourceId: "greenhouse", boardId: "greenhouse:acme", externalId: id, title: "Head of Growth", company: "Acme",
  sourceUrl: `https://boards.greenhouse.io/acme/jobs/${id}`, applyUrl: `https://boards.greenhouse.io/acme/jobs/${id}`, linkRequired: false,
  descriptionText: "Lead growth.", descriptionComplete: false, locations: [location], countries: [], regionText: [],
  workplace: { value: workplace, from: "fuente" }, remoteFlag: workplace === "remoto", employmentType: null, salary: null,
  publishedAt: null, updatedAt: null, expiresAt: null,
});

describe("bolsas del Radar en Match", () => {
  it("traduce cada bolsa del Radar al formato del directorio", () => {
    expect(entryFromRadarSource(source({ region: "eu" }), "Acme")).toEqual({ name: "Acme", sourceId: "greenhouse", slug: "acme", region: "eu" });
    expect(entryFromRadarSource(source({ provider: "workday", externalBoardId: "spacex.wd5/SpaceX" }), "SpaceX")).toMatchObject({ sourceId: "workday", slug: "spacex.wd5.SpaceX" });
    expect(entryFromRadarSource(source({ provider: "teamtailor", externalBoardId: "acme.teamtailor.com" }), "Acme")).toMatchObject({ sourceId: "teamtailor", slug: "acme.teamtailor.com" });
    // Match no lee Personio ni páginas propias; una fuente con error o sin bolsa tampoco entra.
    expect(entryFromRadarSource(source({ provider: "personio" }), "Acme")).toBeNull();
    expect(entryFromRadarSource(source({ status: "error" }), "Acme")).toBeNull();
    expect(entryFromRadarSource(source({ externalBoardId: null }), "Acme")).toBeNull();
  });

  it("no repite las del directorio, respeta las fuentes apagadas y marca sólo-elegibles", () => {
    const file = {
      generatedAt: "2026-12-01T00:00:00Z",
      boards: [
        { name: "Clara", sourceId: "greenhouse" as const, slug: "clara", region: "us" as const },
        { name: "Acme", sourceId: "ashby" as const, slug: "acme" },
        { name: "Beta", sourceId: "workday" as const, slug: "beta.wd1.Ext" },
      ],
    };
    const boards = radarBoardsFrom(file, new Set(["greenhouse:clara"]), new Set(["greenhouse", "ashby"]));
    expect(boards).toEqual([{ sourceId: "ashby", boardId: "ashby:acme", slug: "acme", company: "Acme", onlyEligible: true }]);
    expect(radarBoardsFrom(null, new Set(), new Set(["ashby"]))).toEqual([]);
  });

  it("de una bolsa del Radar sólo entran los avisos que se pueden tomar desde Argentina", async () => {
    let inv: Inventory = emptyInventory("fixture");
    let state: SyncState = { lock: null, checkpoint: null };
    const board: Board = { sourceId: "greenhouse", boardId: "greenhouse:acme", slug: "acme", company: "Acme", onlyEligible: true };
    const fetchBoard = async (): Promise<BoardFetch> => ({
      postings: [posting("1", "Buenos Aires, Argentina", "presencial"), posting("2", "Hawthorne, CA, United States", "presencial")],
      complete: true,
      received: 2,
    });
    await runSync({
      boards: [board],
      fetchBoard,
      pauseMs: 0,
      loadInventory: async () => structuredClone(inv),
      saveInventory: async (i) => void (inv = structuredClone(i)),
      loadState: async () => structuredClone(state),
      saveState: async (s) => void (state = structuredClone(s)),
    });
    expect(inv.postings.map((p) => p.externalId)).toEqual(["1"]);
    // La misma bolsa desde el directorio (sin la marca) trae todo, como siempre.
    inv = emptyInventory("fixture");
    await runSync({
      boards: [{ ...board, onlyEligible: undefined }],
      fetchBoard,
      pauseMs: 0,
      loadInventory: async () => structuredClone(inv),
      saveInventory: async (i) => void (inv = structuredClone(i)),
      loadState: async () => structuredClone(state),
      saveState: async (s) => void (state = structuredClone(s)),
    });
    expect(inv.postings.map((p) => p.externalId).sort()).toEqual(["1", "2"]);
  });
});
