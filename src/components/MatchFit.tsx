import type { HandoffMatch, MatchPart } from "@/lib/match/clientStore";
import ScoreRing, { matchLevel } from "./ScoreRing";

const PARTS: { key: keyof HandoffMatch["parts"]; label: string; fixed: boolean }[] = [
  { key: "rol", label: "Rol", fixed: true },
  { key: "seniority", label: "Nivel", fixed: true },
  { key: "requisitos", label: "Requisitos", fixed: false },
  { key: "preferencias", label: "Preferencias", fixed: false },
];

function Lock() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <rect x="3" y="7" width="10" height="7" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

function Bar({ part, fixed }: { part: MatchPart; fixed: boolean }) {
  const pct = part.max > 0 ? Math.round((part.puntos / part.max) * 100) : 0;
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-surface">
      <div className={`h-full rounded-full ${fixed ? "bg-ink/35" : "bg-forest"}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/**
 * El match que Maru calculó en la búsqueda, como punto de partida de la postulación.
 * Rol y nivel dependen de la trayectoria; requisitos y preferencias son lo que las respuestas pueden mostrar mejor.
 */
export default function MatchFit({ match }: { match: HandoffMatch }) {
  return (
    <aside className="w-full shrink-0 rounded-3xl bg-paper p-5 sm:w-[300px]">
      <div className="flex items-center gap-4">
        <ScoreRing value={match.score} size="md" />
        <div>
          <p className="text-sm font-semibold text-muted">Match con el aviso</p>
          <p className="mt-0.5 font-semibold">{matchLevel(match.score).label}</p>
        </div>
      </div>
      <div className="mt-4 space-y-2.5 border-t border-line pt-4">
        {PARTS.map(({ key, label, fixed }) => {
          const part = match.parts[key];
          return (
            <div key={key}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  {fixed && <Lock />}
                  {label}
                </span>
                <span>
                  <b>{part.puntos}</b>
                  <span className="text-muted">/{part.max}</span>
                </span>
              </div>
              <Bar part={part} fixed={fixed} />
            </div>
          );
        })}
      </div>
      <p className="mt-4 text-xs leading-relaxed text-muted">
        Es el match de tu búsqueda. Rol y nivel dependen de tu trayectoria; requisitos y preferencias pueden mejorar si contás lo que tu CV no muestra. No es
        la probabilidad de que te llamen.
      </p>
    </aside>
  );
}
