"use client";

import { useEffect, useMemo, useState } from "react";
import { trackRadar } from "@/lib/radar/analytics";
import type { Priority, RadarSettings } from "@/lib/radar/types";
import { radarApi } from "./api";
import { Label, Notice, Skeleton, Tag, Toggle, btnDark, card, field, timezones } from "./ui";

const DAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const PRIORITIES: [Priority, string][] = [
  ["P1", "P1 · soñadas"],
  ["P2", "P2 · objetivo"],
  ["P3", "P3 · para explorar (y lo que sumes desde Match)"],
];

/**
 * Alertas de Mis empresas (salieron de Radar › Automatización, pedido del dueño, 03/12/2026): de qué prioridades
 * avisar apenas aparece una búsqueda, desde qué match, el resumen semanal y el email. Guarda los ajustes completos del
 * Radar cambiando sólo esta parte.
 */
export default function RadarAlertSettings({ email }: { email: string }) {
  const [s, setS] = useState<RadarSettings | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [saving, setSaving] = useState(false);
  const zones = useMemo(timezones, []);

  useEffect(() => {
    radarApi<{ settings: RadarSettings }>("/api/radar/ajustes")
      .then(({ settings }) => {
        setS(settings);
        setSaved(JSON.stringify(settings));
      })
      .catch((e) => setError(e instanceof Error ? e.message : "No pudimos leer tus alertas del Radar."));
  }, []);

  if (error && !s) return <Notice tone="error">{error}</Notice>;
  if (!s) return <Skeleton rows={4} />;

  const up = (patch: Partial<RadarSettings>) => {
    setOk("");
    setS({ ...s, ...patch });
  };
  const prios = new Set<Priority>(s.instantAlerts.priorities?.length ? s.instantAlerts.priorities : ["P1"]);
  const togglePrio = (p: Priority, on: boolean) => {
    const next = new Set(prios);
    if (on) next.add(p);
    else next.delete(p);
    up({ instantAlerts: { ...s.instantAlerts, priorities: (["P1", "P2", "P3"] as Priority[]).filter((x) => next.has(x)) } });
  };
  const dirty = JSON.stringify(s) !== saved;

  async function save() {
    if (!s) return;
    if (s.instantAlerts.enabled && !prios.size) return setError("Elegí al menos una prioridad para las alertas inmediatas.");
    setSaving(true);
    setError("");
    try {
      const { settings } = await radarApi<{ settings: RadarSettings }>("/api/radar/ajustes", { method: "PUT", body: s });
      setS(settings);
      setSaved(JSON.stringify(settings));
      setOk("Alertas guardadas.");
      trackRadar("radar_settings_saved", { status: settings.enabled ? "activo" : "pausado", action: settings.channels.email ? "email" : "in_app" });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron guardar.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`${card} p-5`} aria-labelledby="alertas-radar">
      <h2 id="alertas-radar" className="text-lg font-bold">Mis empresas (Radar)</h2>
      {!s.enabled && (
        <div className="mt-2">
          <Notice tone="warn">El Radar está pausado: no revisa tus empresas ni manda avisos. Se prende en Radar › Automatización.</Notice>
        </div>
      )}
      <Toggle
        id="alertas-inmediatas"
        checked={s.instantAlerts.enabled}
        onChange={(enabled) => up({ instantAlerts: { ...s.instantAlerts, enabled } })}
        label="Apenas aparece una búsqueda"
        hint="Con match alto, elegible y sin requisitos que te dejen afuera."
      />
      <fieldset className="border-t border-line py-3">
        <legend className="text-sm font-semibold">De qué empresas</legend>
        <div className="mt-2 flex flex-col gap-2">
          {PRIORITIES.map(([p, label]) => (
            <label key={p} className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={prios.has(p)} disabled={!s.instantAlerts.enabled} onChange={(e) => togglePrio(p, e.target.checked)} className="h-4 w-4 accent-ink" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center justify-between gap-4 border-t border-line py-3">
        <label htmlFor="alertas-umbral" className="text-sm font-semibold">Match mínimo para avisar</label>
        <select id="alertas-umbral" value={s.instantAlerts.threshold} disabled={!s.instantAlerts.enabled} onChange={(e) => up({ instantAlerts: { ...s.instantAlerts, threshold: Number(e.target.value) } })} className={`${field.replace("w-full ", "")} w-28 shrink-0`}>
          {[70, 75, 80, 85, 90, 95].map((n) => (
            <option key={n} value={n}>{n}</option>
          ))}
        </select>
      </div>
      <div className="border-t border-line">
        <Toggle id="alertas-resumen" checked={s.digest.enabled} onChange={(enabled) => up({ digest: { ...s.digest, enabled } })} label="Resumen semanal" hint="Las mejores 5 oportunidades de tus empresas, cambios, errores y cobertura." />
      </div>
      {s.digest.enabled && (
        <div className="grid gap-3 border-t border-line pt-3 sm:grid-cols-3">
          <div>
            <Label htmlFor="alertas-dia">Día</Label>
            <select id="alertas-dia" value={s.digest.day} onChange={(e) => up({ digest: { ...s.digest, day: Number(e.target.value) } })} className={field}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>{d}</option>
              ))}
            </select>
          </div>
          <div>
            <Label htmlFor="alertas-hora">Hora</Label>
            <input id="alertas-hora" type="time" value={s.digest.time} onChange={(e) => up({ digest: { ...s.digest, time: e.target.value } })} className={field} />
          </div>
          <div>
            <Label htmlFor="alertas-tz">Zona horaria</Label>
            {zones.length ? (
              <select id="alertas-tz" value={s.timezone} onChange={(e) => up({ timezone: e.target.value })} className={field}>
                {!zones.includes(s.timezone) && <option value={s.timezone}>{s.timezone}</option>}
                {zones.map((z) => (
                  <option key={z} value={z}>{z.replace(/_/g, " ")}</option>
                ))}
              </select>
            ) : (
              <input id="alertas-tz" value={s.timezone} onChange={(e) => up({ timezone: e.target.value })} className={field} placeholder="America/Argentina/Buenos_Aires" />
            )}
          </div>
        </div>
      )}
      <div className="mt-4 border-t border-line pt-3">
        <p className="text-sm font-semibold">Por dónde</p>
        <p className="mt-1 text-sm">
          En Maru <Tag tone="ok">Siempre</Tag>
        </p>
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={s.channels.email} onChange={(e) => up({ channels: { ...s.channels, email: e.target.checked } })} className="h-4 w-4 accent-ink" />
          También por email
        </label>
        <p className="mt-1 text-xs text-muted">Se mandan a {email}. Cada email trae un link para darte de baja.</p>
      </div>
      {error && (
        <div className="mt-3">
          <Notice tone="error">{error}</Notice>
        </div>
      )}
      <div className="mt-4 flex items-center gap-3">
        <button type="button" onClick={() => void save()} disabled={!dirty || saving} className={btnDark}>
          {saving ? "Guardando…" : "Guardar cambios"}
        </button>
        {ok && <span role="status" className="text-sm text-brand-dark">{ok}</span>}
      </div>
    </section>
  );
}
