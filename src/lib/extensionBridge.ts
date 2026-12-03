/**
 * Puente con la extensión de Chrome desde el sitio (del lado de la extensión es extension/bridge.js, desde la 0.7.1).
 * La extensión marca el documento con su versión y, si se lo pedimos, abre su página de contactos de una vacante.
 */

/** Versión de la extensión instalada en este navegador, o null si no está (o es anterior a la 0.7.1). */
export function extensionVersionHere(): string | null {
  if (typeof document === "undefined") return null;
  return document.documentElement.dataset.maruExtension || null;
}

/**
 * Le pide a la extensión que abra los contactos que ya buscó para esta vacante. Devuelve true si los abrió;
 * false si no está la extensión, no buscó contactos para esa vacante o no contestó a tiempo.
 */
export function openContactsInExtension(job: { jobUrl: string; title: string; company: string }, timeoutMs = 1500): Promise<boolean> {
  if (typeof window === "undefined" || !extensionVersionHere()) return Promise.resolve(false);
  const id = Math.random().toString(36).slice(2);
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(ok);
    };
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { source?: string; type?: string; id?: string; ok?: boolean } | null;
      if (e.source !== window || !d || d.source !== "maru-extension" || d.type !== "open-contacts-result" || d.id !== id) return;
      done(!!d.ok);
    };
    const timer = window.setTimeout(() => done(false), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ source: "maru-site", type: "open-contacts", id, jobUrl: job.jobUrl, title: job.title, company: job.company }, window.location.origin);
  });
}
