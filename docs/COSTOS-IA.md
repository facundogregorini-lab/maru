# Costo de la IA (Anthropic)

Fecha: 20/11/2026. Pedido del dueño: la clave de Anthropic se venció después de gastar ~US$40 por semana durante 4 semanas (~US$160), y la clave nueva tiene que gastar mucho menos.

## Diagnóstico (20/11)

- Hasta el 19/11, las 15 herramientas de usuario corrían con **Opus 5.5** (US$4 / US$20 por millón de tokens de entrada / salida). Sólo Match usaba Haiku.
- Cada pedido con prosa hacía **dos llamadas**: el borrador y la revisión editorial (Slop Monstruo), las dos con Opus.
- CV para una búsqueda, CV nuevo y carta usaban esfuerzo `high`. En Opus 5.5 el razonamiento no se apaga y se cobra como salida.
- Las herramientas que reciben el CV reenvían el PDF entero en cada pedido (análisis, carta, guion, entrevista): cada página se cobra como imagen más texto.
- No hay caché de prompts ni tope de gasto. La misma clave se usa en producción y en los previews.
- Estimación con Opus: ~US$0,50–0,80 por flujo completo de «Preparar mi postulación». Para cifras reales, mirar el uso por modelo en la consola de Anthropic.
- El 19/11 el dueño cargó en Vercel `ANTHROPIC_MODEL` con Haiku para todo. Desde el 20/11 el código ya no lee esa variable (ver abajo): se puede borrar.

## Modelo por tarea (desde el 20/11)

Precios por millón de tokens (entrada / salida): Haiku 5.5 US$0,10 / 0,50; Sonnet 5.5 US$2 / 10; Opus 5.5 US$4 / 20.

| Nivel | Modelo | Variable de Vercel | Tareas |
|---|---|---|---|
| `rapido` (por defecto) | `claude-haiku-5-5` | `ANTHROPIC_MODEL_RAPIDO` | Leer el CV, análisis de postulación y de CV, preparar e informe de entrevista, turno de entrevista, guion y feedback de video, copiloto, autofill, bullet, párrafo de carta, keywords y la **revisión editorial de todas las herramientas** |
| `redaccion` | `claude-sonnet-5-5` | `ANTHROPIC_MODEL_REDACCION` | CV para una búsqueda (`/api/generate`), CV nuevo (`/api/cv/generate`) y carta (`/api/carta`), con esfuerzo `medium` |
| Match | `claude-haiku-5-5` | `MATCH_MODEL` | Re-evaluación del ranking (sin cambios) |

**Cuentas con plan (desde el 30/11, pedido del dueño):** las cuentas del equipo (`PRO_EMAILS`) y las que tienen una suscripción vigente usan **Opus 5.5 en todo**: borrador, revisión editorial, ranking de Match, Recruiters y Radar (pedidos desde la web). El resto sigue con la tabla de arriba. Lo decide `usesPlanModel` (`src/lib/billing/server.ts`): con el cobro apagado o si no se puede leer la suscripción, el modelo económico. Las rutas se envuelven con `withAccountModel` (`src/lib/billing/http.ts`) y el modelo se elige en `src/lib/planModel.ts`. `ANTHROPIC_MODEL_PLAN` cambia el modelo del plan; `ANTHROPIC_MODEL_PLAN=off` lo apaga sin redeployar código. El cron del Radar (sin sesión) sigue con Haiku. Costo: Opus cuesta ~40 veces Haiku; un ranking de Match (hasta 22 llamadas) pasa de ~US$0,05 a ~US$2, y un «Preparar mi postulación», a ~US$0,50–0,80. Revisar `MARU_IA_USO` en los logs la primera semana.

**Caché del ranking de Match (desde el 01/12, pedido del dueño):** la re-evaluación con IA de cada aviso se guarda cifrada 7 días en Upstash (`maru:match:ia:*`, `src/lib/match/rerank.ts`), además de la hora en memoria. La clave depende del modelo, del perfil, de las preferencias y del contenido del aviso. Volver a entrar al match, guardar, descartar, filtrar o «Ver más» no llama a la IA; cambiar el CV o lo que busca re-evalúa todo; los avisos nuevos del inventario se evalúan de a uno. Antes, cada servidor nuevo de Vercel (memoria vacía) volvía a pagar el ranking completo: con Opus, ~US$2 por visita.

**Corrida del día (desde el 03/12, pedido del dueño):** una corrida completa sin errores vale 24 horas por modelo, perfil y preferencias (`maru:match:ia:corrida:*`). En ese lapso los avisos nuevos o cambiados por la sincronización del inventario no van a la IA (quedan con el orden por reglas); sólo se evalúan las búsquedas que agrega la persona. Así, cada persona paga como mucho un afinado por día mientras no cambie su CV o lo que busca.

**Investigar a fondo (Radar, desde el 01/12):** Opus 5.5 con la búsqueda web de la API (US$10 cada 1.000 búsquedas, más los resultados como tokens de entrada; precio de la página oficial del 01/12/2026). Desde el 01/12 a la tarde: Sonnet 5.5 (`RADAR_RESEARCH_MODEL` lo cambia), 6 búsquedas por tramo (el segundo tramo sólo si el servidor pausó a mitad del informe) y salida de hasta 8.000 tokens. Antes, con Opus, 24 búsquedas y 16.000 tokens, cada corrida costó US$0,90–1,70. 5 investigaciones por día y persona, sólo con plan: unos US$0,30 a US$0,50 por investigación.

**Completar fichas del Radar (desde el 01/12):** siempre con el modelo rápido (`ignorePlan`), también en cuentas con plan. Ese día, con Opus, 340 fichas costaron ~US$3,50; con Haiku son ~US$0,10. Cada corrida deja `MARU_IA_USO` con `etapa: "busqueda_web"` y la cantidad de búsquedas.

Las variables son opcionales: sin ellas rigen los modelos de la tabla. Si la calidad del CV y la carta con Haiku resulta buena, alcanza con cargar `ANTHROPIC_MODEL_REDACCION=claude-haiku-5-5` en Vercel.

Haiku no tiene respaldo del lado del servidor ante un rechazo: la respuesta se maneja en `askStructured`. Sonnet usa `fallbacks: "default"`.

## CV en PDF (desde el 20/11)

`cvBlocks` (`src/lib/claude.ts`) extrae el texto del PDF en el servidor con `unpdf` y manda sólo el texto. Un PDF mandado como archivo se cobra página por página como imagen más texto (~1.500–3.000 tokens por página); como texto cuesta una fracción. Si el PDF tiene menos de 80 caracteres legibles (escaneo, Canva exportado como imagen) o no se puede leer, se manda el PDF como antes, así la IA lo puede leer igual.

## Medición (desde el 20/11)

Cada llamada a la IA deja una línea en los logs de Vercel (la ruta del pedido ya figura en el log):

```
MARU_IA_USO {"model":"claude-haiku-5-5","etapa":"borrador","entrada":9000,"salida":1500,"usd":0.00165}
```

Para ver el gasto de un período, filtrar los logs por `MARU_IA_USO` y sumar `usd`. Es una estimación con los precios de lista; la cifra que se cobra es la de la consola de Anthropic.

Caché de prompts: descartada por ahora. Con poco tráfico la caché (5 minutos) vence antes de reusarse, y escribirla cuesta 25% más que una entrada normal.

## Barandas para la clave nueva

- Cargar un **límite de gasto mensual** en la consola de Anthropic. Sugerido: US$20 por mes; con el reparto de arriba y el uso de octubre y noviembre debería sobrar.
- Usar claves separadas para producción, previews de Vercel y GitHub Actions (`match-eval`), para ver qué consume cada una.
- La clave va sólo en las variables de Vercel y en los secrets de GitHub Actions, nunca en el repo.
