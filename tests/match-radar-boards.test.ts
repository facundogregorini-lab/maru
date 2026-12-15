import { describe, expect, it } from "vitest";
import type { Board, BoardFetch } from "@/lib/match/connectors";
import { emptyInventory } from "@/lib/match/inventory";
import { FETCHERS } from "@/lib/match/connectors";
import { entryFromRadarSource, radarBoardsFrom, radarJobBoardsFrom, radarOnlySource } from "@/lib/match/radarBoards";
import { runSync, type SyncState } from "@/lib/match/sync";
import type { Inventory, NormalizedPosting } from "@/lib/match/types";
import type { CompanySource } from "@/lib/radar/types";

const source = (over: Partial<CompanySource>): CompanySource => ({
  id: "src", companyId: "d:acme.com", provider: "greenhouse", careersUrl: "", externalBoardId: "acme", status: "success",
  declaredStatus: "", lastAttemptAt: null, lastSuccessAt: null, nextDueAt: null, failureCount: 0, createdAt: "2026-12-01T00:00:00Z", ...over,
});

const posting = (id: string, location: string, workplace: "remoto" | "presencial", descriptionText = "Lead growth."): NormalizedPosting => ({
  sourceId: "greenhouse", boardId: "greenhouse:acme", externalId: id, title: "Head of Growth", company: "Acme",
  sourceUrl: `https://boards.greenhouse.io/acme/jobs/${id}`, applyUrl: `https://boards.greenhouse.io/acme/jobs/${id}`, linkRequired: false,
  descriptionText, descriptionComplete: false, locations: [location], countries: [], regionText: [],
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

  it("de una bolsa del Radar no entran los avisos de otro país que no se toman ni mudándose", async () => {
    let inv: Inventory = emptyInventory("fixture");
    let state: SyncState = { lock: null, checkpoint: null };
    const board: Board = { sourceId: "greenhouse", boardId: "greenhouse:acme", slug: "acme", company: "Acme", onlyEligible: true };
    const fetchBoard = async (): Promise<BoardFetch> => ({
      postings: [
        posting("1", "Buenos Aires, Argentina", "presencial"),
        posting("2", "Hawthorne, CA, United States", "presencial"),
        posting("3", "Remote", "remoto"),
        posting("4", "Hawthorne, CA, United States", "presencial", "This role requires U.S. citizenship due to ITAR."),
        posting("5", "Austin, TX, United States", "presencial", "We are unable to sponsor visas for this role."),
      ],
      complete: true,
      received: 5,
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
    // El remoto que no aclara región queda «por confirmar» y entra. El presencial en EE. UU. también, para quien se
    // mudaría; no los que exigen ciudadanía o dicen que no tramitan visa.
    expect(inv.postings.map((p) => p.externalId).sort()).toEqual(["1", "2", "3"]);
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
    expect(inv.postings.map((p) => p.externalId).sort()).toEqual(["1", "2", "3", "4", "5"]);
  });

  it("los avisos que el Radar ya leyó en careers propias, Personio o Workable entran como una bolsa por empresa", async () => {
    expect(radarOnlySource(source({ provider: "personio", externalBoardId: "acme" }))).toBe(true);
    expect(radarOnlySource(source({ provider: "careers", externalBoardId: null }))).toBe(true);
    expect(radarOnlySource(source({ provider: "careers", status: "error" }))).toBe(false);
    expect(radarOnlySource(source({ provider: "greenhouse" }))).toBe(false);

    const file = {
      generatedAt: "2026-12-03T00:00:00Z",
      companies: [
        { key: "d-acme.com", name: "Acme", jobs: [
          { id: "j1", title: "Head of Growth", url: "https://acme.com/careers/1", location: "Buenos Aires, Argentina", remoteType: "presencial" as const, publishedAt: null, description: "Lideras growth." },
          { id: "j2", title: "Marketing Lead", url: "https://acme.com/careers/2", location: "Berlin, Germany", remoteType: "presencial" as const, publishedAt: null },
        ] },
        { key: "d-vacia.com", name: "Vacía", jobs: [] },
      ],
    };
    expect(radarJobBoardsFrom(file, new Set(["greenhouse"]))).toEqual([]);
    const boards = radarJobBoardsFrom(file, new Set(["radar"]));
    expect(boards.map((b) => [b.boardId, b.company, b.onlyEligible, b.preloaded?.length])).toEqual([["radar:d-acme.com", "Acme", true, 2]]);
    expect(boards[0].preloaded![0]).toMatchObject({ sourceId: "radar", boardId: "radar:d-acme.com", externalId: "j1", company: "Acme", applyUrl: "https://acme.com/careers/1", descriptionText: "Lideras growth.", locations: ["Buenos Aires, Argentina"] });
    // El conector no pide nada a la red: devuelve lo que trajo el Radar.
    expect((await FETCHERS.radar(boards[0])).received).toBe(2);

    let inv: Inventory = emptyInventory("fixture");
    let state: SyncState = { lock: null, checkpoint: null };
    await runSync({
      boards,
      pauseMs: 0,
      loadInventory: async () => structuredClone(inv),
      saveInventory: async (i) => void (inv = structuredClone(i)),
      loadState: async () => structuredClone(state),
      saveState: async (s) => void (state = structuredClone(s)),
    });
    // Berlín presencial no se puede tomar desde Argentina, pero sí mudándose: entra (el ranking decide a quién mostrarlo).
    expect(inv.postings.map((p) => p.externalId)).toEqual(["j1", "j2"]);
  });
});
