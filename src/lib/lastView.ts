/**
 * Lo último que se vio en cada sección (pedido del dueño, 03/12/2026): al volver a Match, Búsquedas o Radar sin
 * cambiar ningún criterio, se muestra lo que quedó y no se vuelve a cargar. Vive en memoria y en sessionStorage
 * (la pestaña del navegador): no sale del navegador y se borra al cerrarla.
 */

type Entry<T> = { key: string; at: number; data: T };

const memory = new Map<string, Entry<unknown>>();
const PREFIX = "maru:ultimo:";

function storage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** Lo guardado para `name` si es de este mismo `key` (los criterios) y no tiene más de `maxAgeMs`. */
export function readLast<T>(name: string, key: string, maxAgeMs: number, now = Date.now()): T | null {
  let e = memory.get(name) as Entry<T> | undefined;
  if (!e) {
    try {
      const raw = storage()?.getItem(PREFIX + name);
      if (raw) e = JSON.parse(raw) as Entry<T>;
    } catch {
      e = undefined;
    }
  }
  if (!e || e.key !== key || now - e.at > maxAgeMs) return null;
  memory.set(name, e);
  return e.data;
}

export function writeLast<T>(name: string, key: string, data: T, now = Date.now()): void {
  const e: Entry<T> = { key, at: now, data };
  memory.set(name, e);
  try {
    storage()?.setItem(PREFIX + name, JSON.stringify(e));
  } catch {
    // sin lugar en sessionStorage: queda en memoria mientras dure la página
  }
}

/** Borra lo guardado de los nombres que empiezan con `prefix` (por ejemplo, después de un cambio en el Radar). */
export function forgetLast(prefix: string): void {
  for (const k of [...memory.keys()]) if (k.startsWith(prefix)) memory.delete(k);
  const s = storage();
  if (!s) return;
  try {
    for (let i = s.length - 1; i >= 0; i--) {
      const k = s.key(i);
      if (k?.startsWith(PREFIX + prefix)) s.removeItem(k);
    }
  } catch {
    // nada que borrar
  }
}

/** Última ruta visitada de una sección («/busquedas?area=marketing»), para que la barra lateral vuelva ahí. */
export function lastPath(section: string): string | null {
  return readLast<string>(`ruta:${section}`, "ruta", 12 * 60 * 60_000);
}

export function rememberPath(section: string, path: string): void {
  writeLast(`ruta:${section}`, "ruta", path);
}
