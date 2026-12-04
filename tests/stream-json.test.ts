import { describe, expect, it } from "vitest";
import { streamJson } from "@/lib/streamJson";

describe("streamJson (0.8.2)", () => {
  it("empieza a responder enseguida y termina con el JSON", async () => {
    let listo!: (r: Response) => void;
    const res = streamJson(() => new Promise<Response>((r) => (listo = r)), 10);
    const reader = res.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe(" ");
    listo(Response.json({ contactos: [1] }));
    let text = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      text += new TextDecoder().decode(value);
    }
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ contactos: [1] });
  });
  it("un error viaja en el cuerpo con su estado", async () => {
    const res = streamJson(async () => Response.json({ error: "Actualizá la extensión", code: "EXTENSION_OUTDATED" }, { status: 426 }));
    expect(await res.json()).toEqual({ error: "Actualizá la extensión", code: "EXTENSION_OUTDATED", httpStatus: 426 });
    const boom = streamJson(async () => {
      throw new Error("x");
    });
    expect(await boom.json()).toMatchObject({ httpStatus: 500 });
  });
});
