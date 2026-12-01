"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import VoiceButton from "@/components/VoiceButton";
import type { Priority } from "@/lib/radar/types";
import { radarApi } from "./api";
import { Monogram, Notice, btnDark, btnGhost, card, field } from "./ui";

type Hit = { name: string; domain: string | null; headquarters: string | null; description: string; reason: string; verified?: boolean; sources?: string[] };
type Job = { id: string; status: "running" | "done" | "error"; sector: string | null; prompt: string; step: string; searches: number; startedAt: string; results: Hit[]; error: string | null };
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
  const [planLink, setPlanLink] = useState(false);
  const [job, setJob] = useState<Job | null>(null);
  const [more, setMore] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setHits(null);
    setPicked(new Set());
    setStatus({});
    setError("");
  }, [sector]);

  // Investigación a fondo: consulta el avance cada 3 segundos hasta que termina.
  const poll = useCallback(async () => {
    try {
      const { job: j } = await radarApi<{ job: Job | null }>("/api/radar/empresas/investigar");
      setJob(j);
      if (j?.status === "running") timer.current = setTimeout(() => void poll(), 3000);
      else if (j?.status === "done") {
        setHits(j.results);
        setPicked(new Set());
        setStatus({});
      } else if (j?.status === "error") setError(j.error ?? "La investigación no se pudo terminar.");
    } catch {
      timer.current = setTimeout(() => void poll(), 6000);
    }
  }, []);

  // Si había una investigación en curso (se recargó la página), se retoma.
  useEffect(() => {
    radarApi<{ job: Job | null }>("/api/radar/empresas/investigar")
      .then(({ job: j }) => {
        if (j?.status === "running") {
          setJob(j);
          void poll();
        }
      })
      .catch(() => {});
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [poll]);

  async function research() {
    if (prompt.trim().length < 8) {
      setError("Para investigar a fondo, contá con más detalle qué buscás (por ejemplo, el sector y el país).");
      return;
    }
    setError("");
    setPlanLink(false);
    try {
      const r = await radarApi<{ job: Job }>("/api/radar/empresas/investigar", { method: "POST", body: { sector, prompt } });
      setJob(r.job);
      setHits(null);
      timer.current = setTimeout(() => void poll(), 3000);
    } catch (e) {
      const code = (e as { code?: string }).code;
      setPlanLink(code === "PLAN_REQUIRED");
      setError(e instanceof Error ? e.message : "No se pudo empezar la investigación.");
    }
  }

  async function searchMore() {
    if (!hits) return;
    setMore(true);
    setError("");
    try {
      const skip = hits.flatMap((h) => [h.name, ...(h.domain ? [h.domain] : [])]);
      const r = await radarApi<{ results: Hit[] }>("/api/radar/empresas/explorar", { method: "POST", body: { sector, prompt, skip } });
      const seen = new Set(hits.map((h) => h.name.toLowerCase()));
      const fresh = r.results.filter((h) => !seen.has(h.name.toLowerCase()));
      if (!fresh.length) setError("No encontré más empresas para ese pedido. Probá «Investigar a fondo» o cambiá las palabras.");
      setHits([...hits, ...fresh]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos buscar más empresas.");
    } finally {
      setMore(false);
    }
  }
  const researching = job?.status === "running";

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
        <button type="button" className={btnDark} disabled={loading || researching} onClick={() => void search()}>
          {loading ? "Buscando…" : "Buscar empresas"}
        </button>
        <button type="button" className={btnGhost} disabled={loading || researching} onClick={() => void research()} title="Busca en internet y comprueba cada criterio en el sitio de la empresa. Tarda de 1 a 3 minutos.">
          {researching ? "Investigando…" : "Investigar a fondo"}
        </button>
      </div>
      <p className="mt-1 text-xs text-muted">«Buscar empresas» responde al instante con lo que la IA ya conoce. «Investigar a fondo» busca en internet, entra a los sitios y trae hasta 40 empresas con los links donde comprobó cada dato (tarda de 1 a 3 minutos).</p>
      {researching && job && (
        <div className="mt-3" role="status" aria-live="polite">
          <Notice>
            {job.step}
            {job.searches > 0 && !job.step.includes("búsquedas") ? ` · ${job.searches} búsquedas` : ""} · podés seguir usando la página mientras tanto.
          </Notice>
        </div>
      )}
      {error && (
        <div className="mt-3">
          <Notice tone="error">
            {error}
            {planLink && <> <Link href="/precios" className="underline">Ver planes</Link></>}
          </Notice>
        </div>
      )}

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
                          <span className="mt-0.5 block text-xs text-muted">
                            {h.verified !== undefined && <b className={h.verified ? "text-ink" : ""}>{h.verified ? "Comprobado" : "Sin confirmar"}: </b>}
                            {h.reason}
                          </span>
                          {h.sources && h.sources.length > 0 && (
                            <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs">
                              {h.sources.map((u, i) => (
                                <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2" onClick={(e) => e.stopPropagation()}>
                                  Fuente {i + 1}
                                </a>
                              ))}
                            </span>
                          )}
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
                <button type="button" className={btnGhost} disabled={more || adding || researching} onClick={() => void searchMore()}>
                  {more ? "Buscando más…" : "Buscar más"}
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
