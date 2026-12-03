"use client";

import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { EXTENSION_STORE_URL } from "@/lib/extensionVersion";
import { lastPath, rememberPath } from "@/lib/lastView";
import { usePathname, useSearchParams } from "next/navigation";
import { useRadarVisible } from "@/components/radar/useRadarVisible";

type Item = { href: string; label: string; icon: React.ReactNode };

/** Radar laboral (detrás de RADAR_ENABLED): va debajo de Match. */
export const RADAR_ITEM: Item = {
  href: "/radar",
  label: "Radar laboral",
  icon: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M12 12 17.5 6.5M12 4v2M20 12h-2" />
      <circle cx="12" cy="12" r="1.2" />
    </>
  ),
};

/** Alertas de Match y del Radar juntas (pedido del dueño, 03/12/2026): va debajo de Match y Radar. */
export const ALERTS_ITEM: Item = {
  href: "/alertas",
  label: "Alertas",
  icon: <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />,
};

/** Íconos de la barra lateral. Orden pedido por el dueño (03/12/2026): Match, Radar, Búsquedas, Seguimiento y el resto. */
const ITEMS: Item[] = [
  {
    href: "/match",
    label: "Match",
    icon: (
      <>
        <circle cx="12" cy="12" r="8" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="12" cy="12" r="0.8" />
      </>
    ),
  },
  { href: "/busquedas", label: "Búsquedas", icon: <path d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" /> },
  { href: "/seguimiento", label: "Seguimiento", icon: <path d="M4 5h4v14H4zM10 5h4v9h-4zM16 5h4v6h-4z" /> },
  { href: "/cv", label: "CV", icon: <path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7" /> },
  { href: "/postulacion", label: "Postular", icon: <path d="m4 12 16-8-6 16-3-6zM11 14l9-10" /> },
  { href: "/carta", label: "Carta", icon: <path d="M3 6h18v12H3zM3 7l9 6 9-6" /> },
  { href: "/entrevista", label: "Entrevista", icon: <path d="M5 5h14v10H10l-5 4zM9 9h6M9 12h4" /> },
  { href: "/video", label: "Video", icon: <path d="M3 7h12v10H3zM15 10l6-3v10l-6-3" /> },
  { href: EXTENSION_STORE_URL, label: "Extensión", icon: <path d="M9 4h4v3a2 2 0 1 0 0 4v0h4v4h-3a2 2 0 1 0 0 4H9v-4a2 2 0 1 1 0-4V7H5V4h4" /> },
];

/** Los ítems de la barra; con el flag apagado, sin Radar. */
export function navItems(radar: boolean): Item[] {
  const i = ITEMS.findIndex((it) => it.href === "/match");
  return [...ITEMS.slice(0, i + 1), ...(radar ? [RADAR_ITEM] : []), ALERTS_ITEM, ...ITEMS.slice(i + 1)];
}

/** Secciones que vuelven a lo último que se vio (pestaña del Radar, filtros de Búsquedas). */
const REMEMBERED = ["/busquedas", "/radar", "/match"];
const sectionOf = (path: string) => REMEMBERED.find((s) => path === s || path.startsWith(`${s}/`));

/** Anota la ruta actual (con sus filtros) de la sección en la que se está. */
function RememberPath() {
  const path = usePathname();
  const params = useSearchParams();
  useEffect(() => {
    const section = sectionOf(path);
    const q = params.toString();
    if (section) rememberPath(section, q ? `${path}?${q}` : path);
  }, [path, params]);
  return null;
}

export default function SideNav() {
  const path = usePathname();
  const radar = useRadarVisible();
  // Después de montar (en el servidor no hay memoria): cada sección apunta a lo último que se vio de ella.
  const [last, setLast] = useState<Record<string, string>>({});
  useEffect(() => {
    setLast(Object.fromEntries(REMEMBERED.map((s) => [s, lastPath(s) ?? s])));
  }, [path]);
  return (
    <nav className="flex flex-col gap-1">
      <Suspense fallback={null}>
        <RememberPath />
      </Suspense>
      {navItems(radar).map((it) => {
        const on = path.startsWith(it.href);
        return (
          <Link
            key={it.href}
            href={on ? it.href : (last[it.href] ?? it.href)}
            aria-current={on ? "page" : undefined}
            className={`flex h-14 w-14 flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-medium transition-colors ${it === RADAR_ITEM ? "text-center leading-[11px]" : ""} ${on ? "bg-white shadow-sm" : "hover:bg-white/70"}`}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              {it.icon}
            </svg>
            {it.label}
          </Link>
        );
      })}
    </nav>
  );
}
