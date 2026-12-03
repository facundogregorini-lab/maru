import { describe, expect, it } from "vitest";
import { forgetLast, readLast, writeLast } from "@/lib/lastView";

describe("lo último que se vio en cada sección", () => {
  it("devuelve lo guardado sólo con los mismos criterios y mientras no venza", () => {
    writeLast("match:ranking", "criterios-a", { n: 1 }, 1000);
    expect(readLast("match:ranking", "criterios-a", 60_000, 2000)).toEqual({ n: 1 });
    expect(readLast("match:ranking", "criterios-b", 60_000, 2000)).toBeNull();
    expect(readLast("match:ranking", "criterios-a", 60_000, 70_000)).toBeNull();
  });

  it("un cambio en el Radar borra lo recordado del Radar y no lo de Match", () => {
    writeLast("radar:/api/radar/empresas", "u", [1], 1000);
    writeLast("match:otro", "k", [2], 1000);
    forgetLast("radar:");
    expect(readLast("radar:/api/radar/empresas", "u", 60_000, 2000)).toBeNull();
    expect(readLast("match:otro", "k", 60_000, 2000)).toEqual([2]);
  });
});
