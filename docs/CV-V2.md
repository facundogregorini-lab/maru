# CV V2: auditoría y plan

Fecha: 08/12/2026. Pedido del dueño: rehacer el motor de CV para que arme el CV más fuerte posible **sin salirse de lo que la persona puede respaldar**. El pedido incluye una capa de evidencia, el análisis de la vacante, el cruce requisito por requisito, tres evaluaciones separadas, revisores independientes, un control de hechos, iteraciones con tope, un PDF validado y evaluaciones automáticas.

Este documento registra la auditoría (paso 1 del pedido) antes de cambiar el código. Cada etapa del plan es una PR chica que se mergea con la CI en verde y se anota en `docs/PENDIENTES.md`.

## 1. Cómo funciona hoy

### Flujos

| Flujo | Pantalla | Llamadas | Modelo |
|---|---|---|---|
| CV para una vacante («Preparar mi postulación») | `src/components/Flow.tsx` | `/api/profile` y `/api/analyze` en paralelo, después `/api/generate` y, si hay match, `/api/postulacion/match` | perfil y análisis: Haiku; generación: Sonnet (`nivel: "redaccion"`), esfuerzo `medium`; cuentas con plan: Opus en todo |
| CV general («Creá tu CV») | `src/components/CvBuilderFlow.tsx` | `/api/profile`, `/api/cv/analyze`, `/api/cv/generate` | igual |
| Editor | `src/components/cv/CvEditor.tsx` | `/api/bullet` (reescribir un logro), `/api/cv/keywords` (frases con palabras que faltan) | Haiku |
| Exportación | `src/lib/export/client.ts` → `/api/export/pdf` | Chromium imprime el HTML de la vista previa; Word con `docx` | sin IA |

Todas las llamadas pasan por `askStructured` (`src/lib/claude.ts`): salida estructurada validada con Zod, más una segunda pasada editorial (Slop Monstruo) sólo sobre la prosa marcada en `editorialPaths`. Cada llamada deja `MARU_IA_USO` con tokens y costo estimado.

### Datos

- **Perfil** (`ProfileSchema`): extracción literal del CV o del PDF de LinkedIn. Por experiencia guarda empresa, cargo, inicio, fin, ubicación, descripción, `logros: string[]` y `fragmentos_incompletos`. No tiene ids, métricas estructuradas, alcance (equipo, presupuesto, mercados), fuente ni estado de confirmación.
- **Datos faltantes** (`src/lib/gaps.ts`): preguntas por email, fechas, el dato que LinkedIn borra en negrita y el nivel de idioma. La respuesta al dato faltante se agrega como un logro más, con el texto «(dato aportado por la persona…)».
- **Análisis** (`AnalysisSchema`): puesto, empresa, idioma, país, `requisitos_clave: string[]`, `palabras_clave_ats` (10–20), `fortalezas_detectadas`, `brechas`, 3–5 preguntas, campos del formulario y template. Todo en **una** llamada con Haiku.
- **Generación** (`GenerationSchema`): titular, resumen, 3 logros clave, 8–14 habilidades y, por experiencia, `indice`, `incluir` y `logros` reescritos. `buildCvDoc` (`src/lib/cv.ts`) copia del perfil, por código, la empresa, el cargo, las fechas, los estudios, los idiomas y el contacto. Eso está bien y se mantiene.

### Puntajes

- **«Compatibilidad ATS»** (`src/lib/ats.ts`, `AtsPanel`): 70% de las palabras clave de la vacante presentes en el texto y 30% de chequeos de estructura (email, fechas, secciones, sin corchetes, largo menor a 9.000 caracteres).
- **Match** (sólo si la persona viene del ranking): reglas de nivel, función y salario (`src/lib/match/fit.ts`) más la re-evaluación con IA. `fitProgress` estima por cuenta cuánto sube con cada respuesta y `/api/postulacion/match` lo vuelve a medir con IA (`REMATCH_SYSTEM`).

### Tests y observabilidad

- `tests/api-cv.test.ts` mockea la IA y prueba las rutas. `cv-keywords`, `cv-pdf-text`, `export-pdf` y `writing` prueban piezas sueltas.
- No hay fixtures de CV completos ni una evaluación de calidad del CV generado. Sí existe `match-eval` para el ranking de Match, con fixtures y workflow.
- La observabilidad es la línea `MARU_IA_USO` por llamada y los eventos de PostHog. No hay registro por etapa del CV ni de por qué se descartó un contenido.

## 2. Causas raíz de las debilidades

1. **No hay capa de evidencia.** Los logros son strings sin id, sin métrica estructurada y sin fuente. El generador recibe el perfil entero y devuelve texto libre, y nada después comprueba que cada afirmación salga de un logro de **esa** experiencia. Por eso una cifra puede pasar de una empresa a otra, sobre todo en `logros_clave` y en el `resumen`, que mezclan toda la trayectoria.
2. **Las reglas de verdad están sólo en el prompt.** «NUNCA inventes métricas» y «palabras clave cuando haya evidencia real» no tienen un control en código. La única validación posterior es el esquema Zod y la pasada de estilo.
3. **El puntaje premia las palabras clave.** «Compatibilidad ATS» es 70% cobertura de palabras de la vacante. El editor ofrece «sumar» cada palabra que falta (`/api/cv/keywords`), y `cleanProposals` sólo verifica que la frase contenga la palabra y apunte a una experiencia existente. El incentivo es rellenar; además, el nombre sugiere una nota de un ATS real, que no tenemos.
4. **El encaje y la redacción no están separados.** No hay un puntaje de encaje propio del flujo del CV (el match aparece sólo si se viene del ranking), y el de «ATS» mejora con la redacción. Una persona que no cumple un requisito obligatorio puede ver 85 «Muy buena».
5. **La vacante se lee en plano.** `requisitos_clave` no distingue obligatorio de deseable, no tiene pesos ni separa la elegibilidad (permiso de trabajo, ubicación, idioma, títulos habilitantes). Leer la vacante, cruzarla con el CV, preguntar, listar el formulario y elegir el template salen de una sola llamada con el modelo rápido.
6. **No hay cruce requisito por requisito.** Las brechas son frases sueltas sin ids de evidencia y sin el estado «quizás lo tenés pero no está escrito». Por eso las preguntas apuntan bien, pero sus respuestas no quedan como evidencia confirmada.
7. **Las cuentas de años las hace la IA.** El prompt de sistema pide «calcular la duración de experiencias vigentes» con la fecha actual. Nada calcula los años en código ni descuenta los empleos superpuestos, así que «15+ años» en un resumen puede ser inflado.
8. **No hay revisión de fondo.** La segunda pasada es de estilo, y no hay revisores de ATS, recruiting ni hiring manager, ni un control de hechos, ni una comparación contra la versión anterior. Tampoco hay iteración: se genera una vez.
9. **Faltan una estrategia y una regla de largo por nivel.** El prompt pide 2–5 logros por experiencia reciente, 0–2 para las antiguas y `incluir=false` para lo de más de 12 años. En un perfil ejecutivo, eso puede borrar la progresión de carrera y el alcance (capas de gestión, presupuesto, mercados). El chequeo de largo castiga más de 9.000 caracteres sin mirar el nivel.
10. **El titular es libre.** Puede tomar el nombre del puesto de la vacante si «es honesto», pero nada lo controla. Los cargos de cada experiencia sí se copian del perfil.
11. **La fuente no se distingue.** Un CV que armó Maru y la persona vuelve a subir se lee igual que uno original. Las respuestas a las preguntas tampoco quedan marcadas como «confirmado por la persona».
12. **El PDF no se valida.** Sale con texto real (Chromium imprime HTML), pero no se extrae el texto del PDF para compararlo con el CV, y no se controlan los glifos rotos, los cortes de página ni el orden de lectura.

## 3. Plan por etapas

Cada etapa es una PR chica con tests. Las etapas 1, 2 y 7 no suman llamadas a la IA.

| Etapa | Qué | Costo de IA |
|---|---|---|
| 1. Capa de evidencia | `CareerProfile` derivado del perfil por código: id por afirmación (`E3.2` = experiencia 3, logro 2), métricas detectadas con unidad, moneda, empresa y período, estado (`reportado`, `confirmado`, `inferido`, `en_conflicto`, `faltante`), fuente (`linkedin`, `cv`, `texto`, `respuesta`, `cv_de_maru`). Años de experiencia y de liderazgo por unión de intervalos, sin contar dos veces los empleos superpuestos. Detección de fechas en conflicto. | ninguno |
| 2. Lectura de la vacante | `requisitos[]` con id, texto, tipo (`obligatorio` / `deseable`), categoría, peso, explícito o inferido y términos ATS; elegibilidad aparte; nivel y alcance esperados. El código normaliza los pesos a 100. Va dentro de `/api/analyze`, sin llamada nueva, y es compatible con las sesiones guardadas. | casi igual (más salida) |
| 3. Cruce requisito ↔ evidencia | Por requisito: `cumple`, `parcial`, `no_demostrado` o `desconocido`, con los ids de evidencia, recencia, alcance y confianza. El código descarta ids inexistentes. Se calculan tres cosas separadas: **Encaje** (Σ peso × estado), **Riesgo de elegibilidad** (los obligatorios y el permiso de trabajo, nunca promediados) y las preguntas de mayor impacto. | +1 llamada rápida |
| 4. Estrategia y redacción con evidencia | Primero el posicionamiento, 5–8 argumentos, el espacio por experiencia, los logros que no se tocan y el largo según el nivel. Después la redacción: cada bullet, el resumen y cada habilidad citan ids de evidencia. **Control de hechos en código**: una cifra del bullet tiene que estar en la evidencia citada y de la misma experiencia; una habilidad necesita evidencia; sin duplicados; los años salen de la etapa 1. Lo que no pasa se saca y queda registrado. | igual que hoy (Sonnet) |
| 5. Revisores y ciclos con tope | Tres prompts separados (ATS, recruiter ejecutivo, hiring manager), ciegos al puntaje anterior, que devuelven fortalezas, debilidades, omisiones, afirmaciones sin respaldo y mejoras accionables. Hasta 2 ciclos de revisión, configurables. Se corta si la mejora se estanca o si un cambio hace perder evidencia esencial (control de regresión con la misma rúbrica). | +3 rápidas y hasta 2 redacciones por ciclo |
| 6. Resultado para la persona | El CV; Encaje y Calidad de comunicación como puntajes separados; los obligatorios; la matriz requisito ↔ evidencia; qué cambió respecto del original; brechas y riesgos; preguntas de alto impacto; la estrategia de postulación. «Compatibilidad ATS» pasa a llamarse «Términos de la vacante cubiertos» y deja de sumar palabras sin evidencia. Ningún texto promete entrevistas ni habla de la nota de un ATS real. | ninguno |
| 7. PDF validado | Se extrae el texto del PDF generado (`unpdf`) y se compara con `cvToText`; se detectan glifos rotos y se verifica una columna, orden de lectura y saltos de página sin cortar una experiencia. | ninguno |
| 8. Evaluaciones | Fixtures de perfil + vacante para ejecutivo, manager, contribución individual, cambio de carrera y primer empleo. Tests de regresión sin red (con respuestas de la IA grabadas) para: cifras atribuidas a otra empresa, habilidades sin respaldo agregadas por palabras clave, años inflados, un obligatorio que no se cumple escondido detrás de un puntaje alto y el alcance ejecutivo perdido al acortar. Una corrida real opcional en GitHub Actions con el secret de Anthropic y un tope de gasto, como `match-eval`. | sólo la corrida real |

### Costo estimado por CV para una vacante

Con los precios de `docs/COSTOS-IA.md`, la generación de hoy ronda US$0,06–0,08 (Sonnet más la pasada editorial con Haiku). Con V2, peor caso (2 ciclos): una redacción inicial y dos revisiones con Sonnet, más 3 revisores × 3 rondas y el cruce con Haiku, da unos **US$0,20–0,25 por CV**. Las cuentas con plan usan Opus en todo: unos US$0,45–0,60. Hay que decidir el modelo de los revisores y el tope de ciclos (ver «Decisiones del dueño»).

## 4. Decisiones del dueño (08/12/2026)

- Revisores con Haiku y redacción con Sonnet, **hasta 2 ciclos** (unos US$0,20–0,25 por CV en el peor caso; con plan, Opus en todo).
- V2 arranca en **«Preparar mi postulación»**. «Creá tu CV» se suma después con la misma evidencia y el mismo control de hechos.
- El punto 13 del pedido quedó cortado; se sigue con lo que hay y el último caso de regresión es el alcance ejecutivo perdido al acortar.
