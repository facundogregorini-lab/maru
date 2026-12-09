# Probabilidad estimada de entrevista (Seguimiento)

Pedido del dueño (08/12/2026). Cada tarjeta del Seguimiento muestra una estimación orientativa de conseguir una **primera entrevista**, el potencial si se completan las acciones recomendadas y lo que suma la próxima. Busca postulaciones mejores, no más postulaciones.

> «Estimación orientativa basada en tu encaje profesional, las acciones completadas y benchmarks de recruiting. No garantiza una entrevista.»

## Dónde está cada cosa

| Pieza | Archivo |
|---|---|
| Configuración versionada y fuentes (aparte de los datos de cada postulación) | `src/lib/odds/config.ts` |
| Cuenta, potencial y próxima acción (pura, sin IA) | `src/lib/odds/model.ts` |
| Encaje persona-aviso desde Match, Radar y la postulación | `src/lib/odds/fit.ts` |
| Qué cuenta como hecho, vista por estado y foto de cada predicción | `src/lib/odds/card.ts` |
| Eventos versionados (por diferencia entre versiones de la tarjeta) | `src/lib/odds/events.ts` |
| Calibración futura (resultado a 60 días, Brier, curva, segmentos) | `src/lib/odds/calibration.ts` |
| Módulo en la tarjeta y línea de encaje | `src/components/tracker/InterviewOdds.tsx` |
| Campos nuevos de la tarjeta (`fit`, `eligibility`, `referral`, `closedReason`, `statusAt`, `prediction`, `aid`) | `src/lib/tracker.ts` |
| Tests | `tests/interview-odds.test.ts` |
| Capturas de cada estado | `docs/capturas/prob-entrevista/` |

## Modelo `entrevista_v1`

```
oddsBase  = 0,03 / 0,97
encaje    = 2 ^ ((encaje − 70) / 20)
cv        = CV a medida de Maru ? 1,30 : 1
contacto  = referido confirmado ? 3,00 : contacto confirmado ? 1,60 : 1   (el referido reemplaza al contacto)
odds      = oddsBase · encaje · cv · contacto · elegibilidad
p         = odds / (1 + odds)
```

Elegibilidad: elegible 1,00 · por confirmar 0,70 · desconocida 0,85 · requisito excluyente claramente incumplido 0,50 · no elegible: **sin estimación**. Con encaje 75 y elegible: CV estándar 3,5 %, CV a medida 4,6 %, más contacto 7,1 %.

Los coeficientes son **hipótesis de producto**, no efectos causales. Para cambiarlos se crea `ODDS_MODEL_V2` (no se edita la v1) y se apunta `ODDS_MODEL` a la nueva: cada predicción guarda su versión.

## Modelo `entrevista_v2` (vigente desde 09/12/2026)

Pedido del dueño: ver en la tarjeta en qué etapa está cada responsable y que la estimación dependa de ese avance. Igual a la v1 salvo el contacto, que deja de ser sí o no:

```
alcance   = 1 − ∏ (1 − rol · etapa)          sobre los responsables activos (sin descartados)
contacto  = referido confirmado ? 3,00 : 1 + 2 · alcance        (de ×1 a ×3)
rol       = decide 1 · recluta 0,8 · puede referirte 0,5
etapa     = invitación 0,10 · mensaje 0,35 · respondió 0,80 · sin contactar 0
```

- Rol según `kind` de la extensión (`src/lib/odds/card.ts`, `ROLE_OF`): decide = hiring manager, líder del área, probable jefe directo; recluta = recruiter, people, recruiting, recruiting de liderazgo; refiere = puede referirte, puede presentarte, par, equipo (y cualquier tipo nuevo). En la v1 pares y referentes no contaban; ahora suman poco.
- Calibrado para que 6 invitaciones (2 + 2 + 2) den ×1,76, cerca del ×1,6 de la v1. Un mensaje a cada uno: ×2,7.
- Marcar «Responsables contactados» a mano sin responsables cargados vale como un mensaje a quien decide (alcance 0,35).
- **Potencial** = un mensaje a cada responsable (lo que depende de la persona). Que respondan lo supera. La próxima acción nombra al responsable cuyo paso siguiente (invitación o mensaje) más suma.
- **Te refirió**: en la ficha de quien puede referirte. Marca el referido de la tarjeta (`referral`, con `referralBy` = su perfil) y lo deja por lo menos en «Respondió».
- La foto de la predicción suma `alc` (alcance, dos decimales) y los eventos la propiedad `alcance`.
- En la tarjeta, con responsables cargados, el paso «Responsables contactados: n de m» se reemplaza por un bloque **cerrado por defecto** (`src/components/tracker/ContactFunnel.tsx`): «n de m contactados · k respuestas», una barra por etapa y un botón «Invitá / Escribile a {nombre} en LinkedIn» que abre el perfil de quien más suma (el mismo que nombra la estimación) y copia la invitación si la extensión la dejó escrita. Al volver pregunta «¿Le mandaste…?» para marcarlo. «Ver los N» despliega la matriz (una fila por responsable, por rol, un segmento por etapa); tocarla abre el panel con las etapas. Capturas: `responsables-matriz.png` (cerrado), `responsables-abierto.png`, `responsables-etapas.png`.

## Decisiones

- **Encaje, no calidad del CV.** Sale del desglose de Match: rol + nivel + requisitos, sin preferencias (modalidad, salario, contrato: lo que la persona quiere, no lo que sabe). Requisitos sin datos no cuentan (`conocido: false`). Sin rol medido no hay encaje: la tarjeta dice «Sin estimar». En el Radar, experiencia y seniority. El CV a medida nunca cambia el encaje, así no se cuenta dos veces.
- **CV a medida**: sólo el artefacto `cv` que deja la postulación al generar el CV con éxito. Marcarlo a mano («Ya lo hice») no suma y no se vuelve a proponer.
- **Contacto (v1)**: sólo cuando la persona marcó «Invitación enviada», «Mensaje enviado» o «Respondió» con alguien que recluta o decide (hiring manager, recruiter, people, líder del área, jefe directo, recruiting), o marcó el paso a mano. Encontrar contactos o tener la invitación escrita no cuenta. Pares y «puede referirte» no cuentan.
- **Referido**: casilla en el panel «i», separada del contacto. Mandar un mensaje no es un referido.
- **Postularse** es condición, no multiplicador. Antes de enviar se lee «si te postulás». Después de enviar el CV deja de ser acción pendiente (ya no se puede cambiar).
- **Orden de acciones**: CV → postularse → contacto, aunque el contacto sume más. El potencial nunca supone un referido. Las ganancias van en puntos porcentuales.
- **Elegibilidad** de Match: una «no elegible» que igual aparece en Match es porque la persona declaró poder trabajar ahí → por confirmar. Idioma por debajo del nivel pedido o menos del 60 % de los años pedidos → requisito incumplido (`RankedItem.unmet`). Radar «bloqueada» → sin estimación.
- **Estados**: Entrevista y Oferta reemplazan la estimación por el estado logrado. Descartadas pide el motivo (me rechazaron · la retiré · se cerró la búsqueda).
- **Tarjetas anteriores a este cambio** (`src/lib/odds/backfill.ts`, `src/components/tracker/useFitBackfill.ts`): al abrir el Seguimiento, las guardadas o postuladas sin encaje se buscan una vez en Match (un pedido a `/api/match/ranking` por reglas, `ia: false`, las 400 mejores y con las de id del inventario como guardadas; sin costo de proveedores) y en Oportunidades del Radar (si hay sesión). Se buscan por id del inventario, por link y por puesto + empresa: muchas tarjetas que vienen de Match no tienen su id (guardadas desde Oportunidades del Radar o desde la extensión). Cada intento queda en `maru:tracker:encaje:v2`; la que no aparece se reintenta a la semana y dice «No encontramos esta búsqueda en Match ni en tu Radar». Una «no elegible» guardada sin permiso declarado queda no elegible (`RankedItem.eligibilityDeclared`).

## Analítica (PostHog, `capture`)

Eventos: `prob_busqueda_guardada`, `prob_encaje_medido`, `prob_cv_completado`, `prob_postulacion_enviada`, `prob_contacto_confirmado`, `prob_referido_confirmado`, `prob_estimacion_actualizada`, `prob_primera_entrevista`, `prob_postulacion_cerrada`, `prob_oferta`.

Propiedades: `modelo`, `app` (id al azar por tarjeta, no deriva del aviso), `estado`, `encaje`, `cv`, `contacto`, `referido`, `elegibilidad`, `prob`, `prob_modelo`, `dias_desde_envio`, `ts`, y según el evento `fuente`, `motivo`, `prob_anterior`. Nunca puesto, empresa, link, CV, notas ni mensajes (lo prueba el test).

La tarjeta guarda además `prediction.atSubmission` (al enviar) y `prediction.latest` (última antes del resultado; se congela al pasar a Entrevista, Oferta o Descartada), y `statusAt` (primera vez en cada estado, sólo en transiciones reales). Como la tarjeta se sincroniza con la cuenta, la calibración puede correr también sobre esos datos.

## Calibración (cuando haya datos)

- Resultado: invitación a primera entrevista dentro de 60 días del envío. Pendiente (<60 días sin resultado) no es fracaso y queda afuera; retirada y nunca enviada, también.
- Métrica principal sobre la predicción al enviar (sin fuga); secundaria sobre la última antes del resultado.
- `brierScore`, `calibrationCurve` y `bySegment` (encaje, estrategia; seniority y lugar cuando se sumen a la tarjeta). `readyToRecalibrate`: 400 resultados y 30 entrevistas como mínimo. Hasta entonces se mantiene la v1.
- Primer ajuste recomendado: recalibrar sólo la base (intercepto) con los datos; después, regresión logística con los mismos factores y regularización hacia la v1. Las diferencias por acción son asociaciones (quien contacta puede ser distinto de quien no): no leerlas como efectos causales sin un experimento.

## Límites

- Maru no conoce la probabilidad real de cada empresa; las fuentes miden contrataciones, respuestas o embudos en otros mercados.
- El contacto y el referido dependen de lo que marque la persona. Si marca un contacto después de la entrevista pero antes de mover la tarjeta, se filtra en `latest` (por eso la métrica principal usa la foto del envío).
- PostHog sólo corre en producción y sin identificar a la persona.
