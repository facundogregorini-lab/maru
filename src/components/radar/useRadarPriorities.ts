"use client";

import { useEffect, useMemo, useState } from "react";
import { companyKey } from "@/lib/radar/fromMatch";
import type { Priority, TargetView } from "@/lib/radar/types";

/**
 * Prioridad de cada empresa que la persona sigue en el Radar, por nombre comparable (fromMatch.ts). La usa /match para
 * marcar «En tu Radar · P1». Un solo pedido por página; sin sesión o sin Radar queda vacío y no pide ingresar.
 */
let cache: Promise<Map<string, Priority | null>> | null = null;

function load(): Promise<Map<string, Priority | null>> {
  cache ??= fetch("/api/radar/empresas", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<{ items?: TargetView[] }>) : { items: [] }))
    .then((d) => {
      const out = new Map<string, Priority | null>();
      for (const t of d.items ?? []) {
        if (t.target.status !== "activa") continue;
        for (const n of [t.company.name, ...(t.company.aliases ?? [])]) {
          const k = companyKey(n);
          if (k && !out.has(k)) out.set(k, t.target.priority);
        }
      }
      return out;
    })
    .catch(() => new Map());
  return cache;
}

/** undefined: no la sigue (o todavía no se sabe). null: la sigue sin prioridad. */
export function useRadarPriority(company: string): Priority | null | undefined {
  const [p, setP] = useState<Priority | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    load().then((m) => {
      const k = companyKey(company);
      if (alive) setP(m.has(k) ? m.get(k)! : undefined);
    });
    return () => {
      alive = false;
    };
  }, [company]);
  return p;
}

/** Para listas: una función que da la prioridad de cada empresa (undefined si no la sigue). null mientras carga. */
export function useRadarPriorityLookup(): ((company: string) => Priority | null | undefined) | null {
  const [m, setM] = useState<Map<string, Priority | null> | null>(null);
  useEffect(() => {
    let alive = true;
    load().then((x) => alive && setM(x));
    return () => {
      alive = false;
    };
  }, []);
  return useMemo(() => (m ? (company: string) => (m.has(companyKey(company)) ? m.get(companyKey(company))! : undefined) : null), [m]);
}

/** Después de seguir o dejar de seguir una empresa, la próxima lectura vuelve a pedir la lista. */
export function forgetRadarPriorities(): void {
  cache = null;
}
