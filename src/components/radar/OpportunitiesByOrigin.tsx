"use client";

import { useState } from "react";
import MatchView from "./MatchView";
import OpportunitiesView from "./OpportunitiesView";

type Origin = "todas" | "empresas" | "match";
const ORIGINS: [Origin, string][] = [
  ["todas", "Todas"],
  ["empresas", "De mis empresas"],
  ["match", "De Match"],
];

/**
 * Radar › Oportunidades con filtro por origen (pedido del dueño, 03/12/2026): las vacantes de Mis empresas y lo mejor
 * de Match en empresas que no seguís (como P3). Una búsqueda de una empresa que seguís aparece una sola vez: en Mis
 * empresas, con tu prioridad (MatchView deja afuera las empresas que ya seguís).
 */
export default function OpportunitiesByOrigin() {
  const [origin, setOrigin] = useState<Origin>("todas");
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Origen de las oportunidades" className="flex flex-wrap gap-2">
        {ORIGINS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={origin === id}
            onClick={() => setOrigin(id)}
            className={`min-h-10 rounded-full px-4 text-sm font-semibold ring-1 ${origin === id ? "bg-ink text-white ring-ink" : "bg-white ring-black/[0.08] hover:ring-black/30"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {origin !== "match" && <OpportunitiesView />}
      {origin === "todas" && <h2 className="pt-4 text-lg font-bold">De Match, en empresas que no seguís</h2>}
      {origin !== "empresas" && <MatchView />}
    </div>
  );
}
