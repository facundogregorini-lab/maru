import { beforeEach, describe, expect, it, vi } from "vitest";
import { measuredMatch } from "@/lib/fitProgress";
import type { HandoffMatch } from "@/lib/match/clientStore";
import { signedIn } from "./session-helpers";

const askStructured = vi.fn();
vi.mock("@/lib/claude", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/claude")>();
  return { ...actual, askStructured: (...args: unknown[]) => askStructured(...args) };
});
const { POST } = await import("@/app/api/postulacion/match/route");

const match: HandoffMatch = {
  score: 68,
  parts: { rol: { puntos: 34, max: 40 }, seniority: { puntos: 20, max: 25 }, requisitos: { puntos: 8, max: 20 }, preferencias: { puntos: 6, max: 15 } },
};

describe("measuredMatch", () => {
  it("suma la diferencia de requisitos y preferencias y deja rol y nivel", () => {
    const m = measuredMatch(match, { requisitos: 14, preferencias: 9 });
    expect(m.score).toBe(77);
    expect(m.parts.rol).toEqual(match.parts.rol);
    expect(m.parts.requisitos.puntos).toBe(14);
  });

  it("acota cada parte a su máximo y el total a 99", () => {
    const m = measuredMatch({ ...match, score: 95 }, { requisitos: 50, preferencias: -3 });
    expect(m.parts.requisitos.puntos).toBe(20);
    expect(m.parts.preferencias.puntos).toBe(0);
    expect(m.score).toBe(99);
  });

  it("con un rol que encaja poco, no pasa de 40 aunque sumen las respuestas", () => {
    const bajo: HandoffMatch = { ...match, score: 36, parts: { ...match.parts, rol: { puntos: 12, max: 40 } } };
    expect(measuredMatch(bajo, { requisitos: 20, preferencias: 15 }).score).toBe(40);
  });
});

const req = (body: unknown) => new Request("http://localhost/api/postulacion/match", { method: "POST", headers: signedIn(), body: JSON.stringify(body) });
const analysis = { puesto: "Director", empresa: "X", resumen_vacante: "r", requisitos_clave: ["SQL"], brechas: ["SQL"], preguntas: [{ id: "q1", pregunta: "¿SQL?" }] };
const profile = { titulo: "Growth", ubicacion: "", resumen: "", aptitudes: [], experiencia: [] };

describe("/api/postulacion/match", () => {
  beforeEach(() => askStructured.mockReset());

  it("mide con Haiku y devuelve el match nuevo", async () => {
    askStructured.mockResolvedValue({ requisitos: 12, preferencias: 6, resumen: "Ahora se ve el uso de SQL." });
    const res = await POST(req({ match, profile, analysis, answers: { q1: "SQL diario en BigQuery" } }));
    expect(res.status).toBe(200);
    const d = await res.json();
    expect(d.match.score).toBe(72);
    expect(d.resumen).toBe("Ahora se ve el uso de SQL.");
    const call = askStructured.mock.calls[0][0];
    expect(call).toMatchObject({ nivel: "rapido", ignorePlan: true, editorialPaths: ["resumen"] });
    expect(call.content[0].text).toContain("SQL diario en BigQuery");
  });

  it("sin match no llama a la IA", async () => {
    const res = await POST(req({ profile, analysis, answers: {} }));
    expect(res.status).toBe(400);
    expect(askStructured).not.toHaveBeenCalled();
  });
});
