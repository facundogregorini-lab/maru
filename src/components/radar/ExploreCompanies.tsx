"use client";

import { useEffect, useState } from "react";
import VoiceButton from "@/components/VoiceButton";
import type { Priority } from "@/lib/radar/types";
import { radarApi } from "./api";
import { Monogram, Notice, btnDark, btnGhost, card, field } from "./ui";

type Hit = { name: string; domain: string | null; headquarters: string | null; description: string; reason: string };
type Status = "pendiente" | "agregando" | "lista" | "error";

const ejemplo = (sector: string | null) =>
  sector ? `Por ejemplo: empresas de ${sector.toLowerCase()} con oficinas en Argentina` : "Por ejemplo: empresas de exploración espacial con oficinas en Argentina";

/**
 * Explorar empresas nuevas: la persona cuenta (escrito o dictado) qué busca, la IA propone empresas reales que todavía
 * no sigue y elige cuáles sumar. Cada una se agrega con el sector elegido y Maru verifica su sitio y su Careers.
 */
export default function ExploreCompanies({ sector, onAdded }: { sector: string | null; onAdded: (names: string[]) => Promise<void> }) {
  const [prompt, setPrompt] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [priority, setPriority] = useState<Priority | "">("P2");
  const [loading, setLoading] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setHits(null);
    setPicked(new Set());
    setStatus({});
    setError("");
  }, [sector]);

  async function search() {
    if (!prompt.trim() && !sector) {
      setError("Contá qué tipo de empresas buscás.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const r = await radarApi<{ results: Hit[] }>("/api/radar/empresas/explorar", { method: "POST", body: { sector, prompt } });
      setHits(r.results);
      setPicked(new Set());
      setStatus({});
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos buscar empresas.");
    } finally {
      setLoading(false);
    }
  }

  function toggle(name: string) {
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });
  }

  async function addPicked() {
    const list = (hits ?? []).filter((h) => picked.has(h.name) && status[h.name] !== "lista");
    if (!list.length) return;
    setAdding(true);
    const done: string[] = [];
    // De a dos: cada alta verifica el sitio y lee la página de empleos (puede tardar).
    const queue = [...list];
    const worker = async () => {
      for (let h = queue.shift(); h; h = queue.shift()) {
        setStatus((s) => ({ ...s, [h.name]: "agregando" }));
        try {
          await radarApi("/api/radar/empresas", {
            method: "POST",
            body: { create: { name: h.name, domain: h.domain ?? undefined, industry: sector ?? undefined }, tags: sector ? [sector] : [], priority: priority || null, verify: true },
          });
          done.push(h.name);
          setStatus((s) => ({ ...s, [h.name]: "lista" }));
        } catch {
          setStatus((s) => ({ ...s, [h.name]: "error" }));
        }
      }
    };
    await Promise.all([worker(), worker()]);
    setPicked(new Set());
    setAdding(false);
    if (done.length) await onAdded(done);
  }

  const count = [...picked].filter((n) => status[n] !== "lista").length;

  return (
    <section className={`${card} mt-4 p-4 sm:p-5`} aria-labelledby="explorar-empresas">
      <h3 id="explorar-empresas" className="text-base font-bold">{sector ? `Explorar empresas nuevas de ${sector}` : "Explorar empresas nuevas"}</h3>
      <p className="mt-1 text-sm text-muted">Contá qué tipo de empresas buscás, escrito o en un audio. Maru usa como referencia las que ya seguís{sector ? " en este sector" : ""} y vos elegís cuáles sumar.</p>
      <textarea
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        rows={2}
        maxLength={600}
        placeholder={ejemplo(sector)}
        aria-label="Qué empresas buscás"
        className={`${field} mt-3 min-h-[4.5rem] py-2`}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <VoiceButton compact label="Dictar" onText={(t) => setPrompt((p) => (p ? `${p} ${t}` : t))} />
        <button type="button" className={btnDark} disabled={loading} onClick={() => void search()}>
          {loading ? "Buscando…" : "Buscar empresas"}
        </button>
      </div>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}

      {hits && (
        <div className="mt-4" aria-live="polite">
          {hits.length === 0 ? (
            <p className="rounded-xl bg-surface-5 px-4 py-6 text-center text-sm text-muted">No encontré empresas nuevas para ese pedido. Probá con otras palabras o un criterio menos estricto.</p>
          ) : (
            <>
              <ul className="space-y-2" aria-label="Empresas sugeridas">
                {hits.map((h) => {
                  const st = status[h.name];
                  return (
                    <li key={h.name} className="rounded-xl p-3 ring-1 ring-black/[0.08]">
                      <label className="flex cursor-pointer items-start gap-3">
                        <input type="checkbox" className="mt-1 h-4 w-4 accent-ink" checked={picked.has(h.name) || st === "lista"} disabled={adding || st === "lista"} onChange={() => toggle(h.name)} />
                        <Monogram name={h.name} size={32} />
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold">{h.name}</span>
                          <span className="block text-xs text-muted">{[h.domain, h.headquarters].filter(Boolean).join(" · ")}</span>
                          <span className="mt-1 block text-sm">{h.description}</span>
                          <span className="mt-0.5 block text-xs text-muted">{h.reason}</span>
                        </span>
                        {st && (
                          <span className={`whitespace-nowrap text-xs font-semibold ${st === "error" ? "text-danger-dark" : "text-muted"}`}>
                            {st === "agregando" ? "Agregando…" : st === "lista" ? "Agregada" : st === "error" ? "No se pudo" : ""}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="w-full sm:w-52">
                <select aria-label="Prioridad de las empresas que agregues" value={priority} onChange={(e) => setPriority(e.target.value as Priority | "")} className={field}>
                  <option value="P1">P1 · soñadas</option>
                  <option value="P2">P2 · objetivo</option>
                  <option value="P3">P3 · para explorar</option>
                  <option value="">Por clasificar</option>
                </select>
                </div>
                <button type="button" className={btnDark} disabled={!count || adding} onClick={() => void addPicked()}>
                  {adding ? "Agregando…" : count ? `Agregar ${count === 1 ? "1 empresa" : `${count} empresas`}` : "Elegí las que quieras agregar"}
                </button>
                <button type="button" className={btnGhost} disabled={adding} onClick={() => setPicked(new Set(hits.filter((h) => status[h.name] !== "lista").map((h) => h.name)))}>
                  Elegir todas
                </button>
              </div>
              <p className="mt-2 text-xs text-muted">Sugeridas por IA. Al agregarlas, Maru comprueba el dominio en el sitio oficial y busca su página de empleos.</p>
            </>
          )}
        </div>
      )}
    </section>
  );
}
