import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Cuentas con plan pago o del equipo (PRO_EMAILS): todas sus llamadas usan Opus 5.5, también la revisión
 * editorial y el ranking de Match (pedido del dueño, 30/11/2026). `ANTHROPIC_MODEL_PLAN` cambia el modelo;
 * `ANTHROPIC_MODEL_PLAN=off` lo apaga y esas cuentas vuelven a los de `MODELS` (claude.ts).
 */
const planScope = new AsyncLocalStorage<{ plan: boolean }>();
export const planModel = () => process.env.ANTHROPIC_MODEL_PLAN?.trim() || "claude-opus-5-5";
export const usingPlanModel = () => planScope.getStore()?.plan === true && process.env.ANTHROPIC_MODEL_PLAN?.trim() !== "off";
/** Corre `fn` con el modelo del plan si `plan` es true. */
export const withPlanModel = <T>(plan: boolean, fn: () => Promise<T>): Promise<T> => planScope.run({ plan }, fn);
