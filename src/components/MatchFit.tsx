import type { FitProgress } from "@/lib/fitProgress";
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

const pct = (n: number, max: number) => (max > 0 ? `${Math.min(100, Math.round((n / max) * 100))}%` : "0%");

/** La parte original y, encima, lo que suman las respuestas (en verde neón). */
function Bar({ part, gain, fixed }: { part: MatchPart; gain: number; fixed: boolean }) {
  return (
    <div className="relative h-1.5 overflow-hidden rounded-full bg-surface">
      <div className="absolute inset-y-0 left-0 rounded-full bg-neon transition-all duration-500" style={{ width: pct(part.puntos + gain, part.max) }} />
      <div className={`absolute inset-y-0 left-0 rounded-full ${fixed ? "bg-ink/35" : "bg-forest"}`} style={{ width: pct(part.puntos, part.max) }} />
    </div>
  );
}

/**
 * El match que Maru calculó en la búsqueda, como punto de partida de la postulación.
 * Rol y nivel dependen de la trayectoria; requisitos y preferencias son lo que las respuestas pueden mostrar mejor.
 */
export default function MatchFit({ match, progress }: { match: HandoffMatch; progress?: FitProgress["match"] }) {
  const actual = progress?.actual ?? match.score;
  const subio = actual - match.score;
  const falta = progress ? progress.posible - actual : 0;
  return (
    <aside className="w-full shrink-0 rounded-3xl bg-paper p-5 sm:w-[300px]">
      <div className="flex items-center gap-4">
        <ScoreRing value={actual} size="md" />
        <div>
          <p className="text-sm font-semibold text-muted">Match con el aviso</p>
          <p className="mt-0.5 font-semibold">{matchLevel(actual).label}</p>
          {subio > 0 && <p className="mt-0.5 text-xs font-semibold text-brand-dark">+{subio} con tus respuestas</p>}
        </div>
      </div>
      <div className="mt-4 space-y-2.5 border-t border-line pt-4">
        {PARTS.map(({ key, label, fixed }) => {
          const part = match.parts[key];
          const gain = key === "requisitos" || key === "preferencias" ? (progress?.suma[key] ?? 0) : 0;
          return (
            <div key={key}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  {fixed && <Lock />}
                  {label}
                </span>
                <span>
                  <b>{part.puntos + gain}</b>
                  <span className="text-muted">/{part.max}</span>
                </span>
              </div>
              <Bar part={part} gain={gain} fixed={fixed} />
            </div>
          );
        })}
      </div>
      {falta > 0 && (
        <p className="mt-4 rounded-xl bg-brand-soft px-3 py-2 text-xs font-semibold leading-relaxed text-brand-dark">
          Respondiendo las preguntas puede llegar a {progress!.posible}. Lo demás depende de tu trayectoria o de brechas que no se cubren respondiendo.
        </p>
      )}
      <p className="mt-4 text-xs leading-relaxed text-muted">
        {subio > 0
          ? `Arrancó en ${match.score}, el match de tu búsqueda. Lo que suman tus respuestas es una estimación.`
          : "Es el match de tu búsqueda. Rol y nivel dependen de tu trayectoria; requisitos y preferencias mejoran si contás lo que tu CV no muestra."}{" "}
        No es la probabilidad de que te llamen.
      </p>
    </aside>
  );
}
