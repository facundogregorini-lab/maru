/**
 * Respuesta JSON que empieza a llegar enseguida (0.8.2). Chrome corta los pedidos del service worker de la extensión
 * que tardan más o menos un minuto en recibir respuesta, y armar las fichas de contactos puede tardar más. Así, el
 * servidor responde al toque y manda un espacio cada pocos segundos hasta tener el JSON (los espacios antes de un JSON
 * son válidos). Como el estado HTTP ya salió como 200, un error viaja en el cuerpo con `httpStatus`.
 */
export function streamJson(work: () => Promise<Response>, everyMs = 5000): Response {
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(enc.encode(" "));
      const timer = setInterval(() => {
        try {
          controller.enqueue(enc.encode(" "));
        } catch {
          clearInterval(timer);
        }
      }, everyMs);
      let out: string;
      try {
        const res = await work();
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        out = JSON.stringify(res.ok ? body : { ...body, httpStatus: res.status });
      } catch (err) {
        console.error(err);
        out = JSON.stringify({ error: "Algo salió mal. Probá de nuevo.", code: "UNKNOWN", httpStatus: 500 });
      } finally {
        clearInterval(timer);
      }
      controller.enqueue(enc.encode(out));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
