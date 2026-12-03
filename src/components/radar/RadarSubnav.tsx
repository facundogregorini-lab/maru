"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { trackRadar } from "@/lib/radar/analytics";

export const RADAR_TABS = [
  { href: "/radar/empresas", label: "Mis empresas" },
  { href: "/radar/oportunidades", label: "Oportunidades" },
  { href: "/radar/descubrimiento", label: "Descubrimiento" },
  { href: "/radar/automatizacion", label: "Automatización" },
] as const;

/** Subnav de Radar: en celular se desplaza de costado. */
export default function RadarSubnav() {
  const path = usePathname();
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    trackRadar("radar_viewed", { screen: path.split("/")[2] ?? "empresas" });
    fetch("/api/radar/avisos", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { unread: 0 }))
      .then((d: { unread?: number }) => setUnread(d.unread ?? 0))
      .catch(() => {});
  }, [path]);
  return (
    <nav aria-label="Secciones de Radar laboral" className="-mx-3 flex flex-wrap items-center gap-2 overflow-x-auto px-3 sm:mx-0 sm:px-0">
      <ul className="flex w-max gap-1 rounded-full bg-white p-1 ring-1 ring-black/[0.06]">
        {RADAR_TABS.map((t) => {
          const on = path.startsWith(t.href);
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={on ? "page" : undefined}
                className={`flex min-h-10 items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ink ${on ? "bg-ink text-white" : "hover:bg-surface"}`}
              >
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <Link
        href="/alertas"
        aria-label={unread > 0 ? `Alertas, ${unread} sin leer` : "Alertas"}
        title="Alertas"
        className="relative ml-auto grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white ring-1 ring-black/[0.08] outline-none hover:ring-black/30 focus-visible:ring-2 focus-visible:ring-ink"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-danger px-1 text-[11px] font-bold text-white">{unread}</span>}
      </Link>
    </nav>
  );
}
