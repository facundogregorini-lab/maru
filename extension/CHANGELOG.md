# Cambios de la extensión Maru Coach

No viaja dentro de la extensión (`NOT_SHIPPED` en `src/lib/extensionZip.ts`). El detalle de cada versión y lo que falta probar está en `docs/PENDIENTES.md`.

## 0.8.7 (08/12/2026)

Revisión de dos búsquedas reales (Anthropic, «Customer Marketing Lead, Startups Program», y ARQ, «Head of Growth - Argentina»). En las dos no se abrió ningún perfil, los mejores caminos para un referido quedaron sólo en el texto del contexto y algunas notas salían cortadas.

- **Vuelve a leer perfiles.** LinkedIn dejó de usar un `h1` para el nombre (ahora es un `h2` de la sección de arriba) y el perfil se desplaza dentro de `main`, no en la ventana (visto el 08/12/2026). Maru esperaba el `h1`, no leía ningún perfil y, sin perfiles, tampoco buscaba a tus contactos que conocen a quien decide. «Preparar invitación» tampoco encontraba la tarjeta, ni reconocía el botón nuevo «Invita a X a conectar». Ahora reconoce la tarjeta de arriba por el nombre de la pestaña y baja por `main` para que se dibujen Experiencia y Educación. Un perfil que no se pudo leer queda contado en `stats.perfilesSinLeer`.
- **Los caminos para un referido se vuelven fichas.** Una persona de la búsqueda de liderazgo sin cargo senior («Growth at ARQ») también puede ser par; un fundador o un Head que salió de la búsqueda del equipo también puede ser de «quién decide»; y quien tiene 15 contactos en común con vos o más siempre puede ser referido. Antes quedaban como contexto en la otra parte y nadie los elegía.
- **Ranking.** Los contactos en común suman con una escala que no se aplana (97 ya no vale lo mismo que 10, con tope para no pasar por encima del hiring manager) y, para un referido, estar en la sede del puesto pesa más.
- **Notas sin cortes raros.** El pitch se corta sin terminar en una preposición («…team at.»), sin partir un nombre propio («…at Mercado.») y sin paréntesis abiertos («Ex-founder (Tucán.»). En inglés, «Happy to help with the process» en lugar de «Happy to help the process».
- **Prompt `2026-12-08.2`.** Los fundadores cuentan como quién decide en startups y en puestos de Head o de país; idiomas, años y cargos del CV se citan tal cual («advanced» no es «native/bilingual»); las condiciones del puesto, sólo si las dice el aviso.

Permisos: no cambian.

## 0.8.6 (08/12/2026)

Contactos de la vacante: pocos y buenos. Salió de la vacante «Director, Global Growth Marketing & Sales Enablement» de SpaceX (unidad SpaceXSI, publicidad de Grok y X, Nueva York, ITAR): de 13 contactos servían 1 o 2. Seis eran de Starlink, la recruiter de liderazgo reclutaba para finanzas, dos no trabajaban en SpaceX, no apareció nadie de Ads y los 13 mensajes eran iguales.

- **Lee mejor el aviso.** Además de lo de antes: la unidad de negocio y sus otros nombres, las otras unidades de la empresa, los empleadores con que figura su gente en LinkedIn (xAI), la ciudad, a quién reporta el puesto, las palabras del área y los requisitos que dejan afuera (ciudadanía, residencia, ITAR, clearance, sin sponsorship). ITAR, ciudadanía, clearance y sponsorship también se leen sin IA.
- **Busca primero a quien sería tu hiring manager**, con el cargo al que reporta el puesto. Las búsquedas de liderazgo, equipo y recruiting usan las palabras de la unidad y del área, y filtran por la empresa y por los empleadores de la unidad a la vez.
- **Verifica cada persona.** Sale quien está en otra unidad de la empresa (Starlink en un puesto de SpaceXSI), quien recluta para otra área (finanzas, compras, ingeniería) y quien, según su perfil, hoy trabaja en otra empresa. Si no se puede confirmar la unidad, la ficha dice «No verificado» y nunca va como líder ni hiring manager.
- **Como mucho 6 fichas**, ordenadas por puntaje (rol, unidad, área, ciudad, seniority, 2.º grado y contactos en común), con una línea de «Por qué» en cada una. Rol nuevo: «Probable hiring manager».
- **Un mensaje por tipo de contacto.** A recruiting: el encaje y la oferta de compartir algo más. A quien decide: un logro relacionado con el aviso y una charla de 15 minutos. A un par: una charla corta o un referido. Todos dicen que ya aplicaste y ofrecen aportar al proceso; en inglés, «I just applied for the … role».
- **Avisa los requisitos que no cumplís.** Si el aviso pide ITAR, ciudadanía o residencia, clearance o no patrocina visa y tus datos no lo cumplen (o no los cargaste), la página lo dice arriba de todo, con la frase del aviso y «Revisar mis datos». Tus datos no salen de la extensión.

Permisos: no cambian.

## 0.8.5 (08/12/2026)

La búsqueda de contactos en LinkedIn tardaba más de 8 minutos (el dueño lo vio con SpaceX: «Leyendo perfiles (4 de 10)» a los 8:15, cuando debería rondar 3 a 5). Cada página se llevaba unos 35 segundos, casi todos esperando a que LinkedIn terminara de cargar y de dibujar en una pestaña de fondo.

- **Varias páginas a la vez.** Las búsquedas de personas y de posts, los perfiles y los contactos en común se leen de a 3 pestañas en segundo plano, como quien abre varios perfiles a la vez. Las páginas siguen abriéndose de a una, con la misma pausa de 2,5 a 5,5 segundos entre cada una, y lo leído se suma en el mismo orden que antes (las tarjetas de 1.er grado siguen primero).
- **Sin esperar a que LinkedIn termine de cargar todo.** Maru empieza a leer apenas la página está ahí (LinkedIn sigue bajando imágenes y publicidad varios segundos después de tener el contenido).
- Cuando hay que mostrar una pestaña porque LinkedIn no la dibujó en segundo plano, se muestra de a una.
- Si LinkedIn pide ingresar a mitad de camino, se cierran todas las pestañas abiertas y «Retomar» sigue desde lo último que se terminó de leer.
- `stats` guarda cuánto tardó cada página en promedio (`msPaginas` / `navegaciones`) y cuántas hubo que mostrar (`mostradas`), para medir la próxima búsqueda.

Permisos: no cambian.

## 0.8.4 (04/12/2026)

Parte 3 de la propuesta de la 0.8.2: un solo panel, como en Jobright.

- **El ícono de Maru abre el panel de la derecha** (o lo cierra), en cualquier página. Antes abría un menú aparte, distinto del panel.
- **Inicio del panel**, cuando la página no es un aviso: tu nombre, «Activá Maru en los portales», tu CV con «Ver» y «Cambiar», «Tus datos para formularios» con «Editar», tu seguimiento y el atajo de teclado.
- En el aviso suman «Cambiar» en el CV, «Tu seguimiento» y, si faltan, «Activá Maru en los portales».
- Lo que Chrome sólo deja hacer desde el menú con un clic (dar permiso a los portales o a LinkedIn, cargar el CV) abre el menú de Maru en ese paso. Cambiar el CV ya no borra el anterior hasta que Maru lee el nuevo.
- En las páginas de Chrome y en la Web Store, donde no se puede mostrar el panel, el ícono abre el menú.
- El logo del panel se puede cargar en cualquier página (`web_accessible_resources`), no sólo en los portales.

Permisos: no cambian.

## 0.8.3 (04/12/2026)

Arreglos que salieron de probar la 0.8.2 con la vacante de OpenAI: LinkedIn tardó 14 minutos y las fichas de quién decide fallaron con «No pudimos conectar con Maru» (en los logs, el servidor las había terminado).

- **Una pestaña nueva de LinkedIn por página.** Con una sola pestaña oculta para todo, a los 5 minutos Chrome frenaba sus temporizadores y cada perfil tardaba más de un minuto.
- **Las fichas llegan en camino.** Chrome corta los pedidos del segundo plano de la extensión que tardan cerca de un minuto en responder, y las fichas de quién decide tardaban 60 a 80 segundos. El servidor responde enseguida y manda el resultado cuando lo tiene (`src/lib/streamJson.ts`, con el encabezado `X-Maru-Stream`).

## 0.8.2 (04/12/2026)

Propuesta aprobada por el dueño (canvas «Maru en los portales», filas de la 0.8.2) después de probar la 0.8.1.

**Contactos: más rápido y sin romperse al final.**
- La búsqueda corre en segundo plano (`contactos-busqueda.js`, cargado por `background.js`) y no en la página de contactos. Con la página de fondo, Chrome frenaba sus temporizadores a uno por minuto y una búsqueda de 3 a 5 minutos tardaba 40. Ahora se puede cambiar de pestaña o cerrar la página.
- Cada paso queda guardado. Si algo se corta (Chrome se reinició, se cerró la pestaña de LinkedIn, falló un pedido), «Retomar desde donde quedó» sigue desde ahí sin usar otra búsqueda del cupo. Un perfil o una búsqueda que LinkedIn no dibujó se saltea y la búsqueda sigue.
- Las fichas se arman en dos partes en paralelo (quién decide y recruiting; referidos internos), cada una con un reintento. Si una falla, la otra se muestra igual, con «Reintentar las fichas que faltan».
- La página muestra las fases, una barra y el tiempo; los errores dicen el detalle y ofrecen reintentar sin cupo o empezar de cero.

**Panel.**
- «Ir ↓» en lo que hay que revisar: si el portal volvió a dibujar el formulario, busca el campo por la pregunta; si no lo encuentra, lo dice.
- «Tus datos para formularios» con «Editar» también en el resultado del autocompletado.

**Embudo por contacto (parte 2).**
- Cada ficha tiene abajo su embudo: «Invitación pendiente → Invitación enviada → Mensaje enviado». A tus contactos (1.er grado), «Mensaje pendiente → Mensaje enviado». Se toca una etapa para marcarla (y para volver atrás).
- Con la invitación enviada, el botón pasa a «Copiar mensaje y abrir su perfil» y el mensaje queda a la vista.
- «Descartar» pide un motivo (No es del área, Ya no trabaja ahí, Otra sede o equipo, Otro motivo). Los descartados salen de las pestañas y quedan abajo, en «Descartados», con «Recuperar».
- Arriba, cuántos hay en cada etapa; tocar una filtra la lista.
- En el seguimiento de Maru, los contactos suman «Mensaje enviado» y «Descartado» (los descartados no cuentan como responsables).

**Tus datos.** Los botones Sí/No de autorización de trabajo a veces no respondían (la página guardaba una copia y los botones seguían editando la vieja). Arreglado.

Permisos: no cambian.

## 0.8.1 (03/12/2026)

Propuesta aprobada por el dueño (canvas «Maru en los portales», fila «Propuesta 0.8.1: contactos en tres partes, con referidos internos»). Incluye la 0.8.0, que no llegó a publicarse.

**Contactos de la vacante en tres pestañas.**
- Quién decide: líderes del área, como antes. Si un contacto tuyo los conoce, la ficha dice «Te puede presentar: …» y lleva a ese contacto.
- Recruiting: recruiting del área y de liderazgo.
- Referidos internos, en este orden: (1) tus contactos que conocen a quien decide, (2) los que conocen a recruiting, (3) los que trabajan en la empresa y (4) pares del equipo, a la par o por debajo del puesto (nunca Head, Director, VP ni C-level), primero los de 2.º grado. Cada grupo vacío lo dice. Una persona aparece una sola vez, en el grupo de más prioridad.
- A tus contactos (1.er grado) les toca mensaje, no invitación: el mensaje pide la presentación (o el referido) con un cierre fijo. A los pares, la nota pide un referido interno.

**En LinkedIn.** Después de leer los perfiles, abre «contactos en común» de los 2 primeros líderes y los 2 primeros recruiters (como mucho 4 páginas más, con las mismas pausas). La búsqueda del equipo pasa a 2.º y 3.er grado. Hasta 18 fichas.

Permisos: no cambian.

## 0.8.0 (03/12/2026, no publicada)

Propuesta aprobada por el dueño (canvas «Maru en los portales», fila «Propuesta 0.8: lo que tomamos de Jobright»). Incluye todo lo de la 0.7.2, que no llegó a publicarse.

**Panel.**
- Arriba, el aviso con el match si Maru lo midió (postulación que vino de una búsqueda en Maru). Abajo, «Completar formulario» (en el aviso, «Ir al formulario y completar») con los usos que quedan hoy.
- Una lista con lo de esta postulación: «Tus datos para formularios» (qué falta), el CV que se adjunta («Ver»; si no es a medida, «Adaptar a este aviso»), «Escribir la carta con Maru» (abre la carta de Maru con el link del aviso; avisa si el formulario la pide) y «Quién decide».
- Fija abajo, en el formulario: «N de M obligatorios completos», con «Qué falta», que lleva al primero vacío. Se actualiza al escribir.

**Tus datos para formularios, en una página propia** (`datos.html`).
- De tu CV (lo que ya leyó Maru), autorización de trabajo por país (ciudadanía, permiso, sponsorship, situación y si te mudarías), preferencias (pretensión anual y mensual con moneda, cuándo podés empezar, fecha de inicio, modalidad, cómo te enterás de los puestos y «algo más») e igualdad de oportunidades.
- Para Maru se guardan en el mismo texto `extras` de siempre (el servidor no cambia). Los datos que ya tenías se pasan solos a la página nueva.
- Igualdad de oportunidades: apagada de entrada. Si la activás, cada pregunta arranca en «Prefiero no responder» y la extensión elige la opción del formulario con lo que guardaste. Esas respuestas no salen del navegador: el servidor nunca las recibe ni las contesta.
- En el popup, una tarjeta con qué falta y «Editar».

**Sitio.** La postulación guardada para la extensión suma el match (`match` en `maru:postulaciones:v1`) y `/carta?url=` arranca la carta con ese aviso.

Permisos: no cambian.

## 0.7.2 (03/12/2026, no publicada)

**Panel de Maru en los portales, más grande y en el aviso** (`launcher.js`, reescrito).
- Reemplaza la pastilla de abajo a la izquierda por un panel a la derecha (400 px). Aparece en la página del aviso (Overview) y en la del formulario (Application) de Greenhouse, Lever, Ashby, Workday y el resto de los portales autorizados. Muestra el puesto, tu avance (CV a medida, postulación, responsables) y el CV que se va a adjuntar.
- Se minimiza a una pestaña fija en el borde («Maru» · «Aplicar»). Abajo de 900 px de ancho arranca minimizado.
- «Ir al formulario y completar» lleva al formulario (en Ashby y Lever, a su pestaña de postulación) y muestra antes una vista previa: el CV que se adjunta y qué se va a completar, agrupado («De tu CV», respuestas, «Tus datos para formularios», «Te toca a vos»). La vista previa no usa IA ni gasta usos.
- El resultado muestra un anillo de completitud y la lista de campos para revisar o que faltan, cada uno con «Ir ↓», que lleva al campo. En el formulario, cada pregunta queda marcada «Maru», «Revisá» o «Falta».
- «Ya la envié» la guarda en tu seguimiento como Postulada, con la fecha. «Ver» abre el CV que se adjunta.
- Sin límite de tiempo para detectar el formulario (antes, 2 minutos).

**Popup.**
- «Activar en todos los portales» pasa a una tarjeta negra arriba de todo. Con los portales activos queda una línea con «Desactivar».
- La tarjeta del CV muestra el archivo (con puntos suspensivos si el nombre es largo) y, si para el aviso abierto hay un CV a medida, cuál es y cuándo se armó.
- «Tus datos para formularios» son campos con nombre (pretensión salarial, disponibilidad, permiso de trabajo, modalidad, fecha de inicio). Se guardan en el mismo formato de texto que antes.

Datos: lo nuevo queda en el navegador (`appliedJobs` en `chrome.storage.local`, el CV para «Ver» en `chrome.storage.session`). «Ya la envié» usa el mismo `/api/tracking/application` de la 0.7.0. El manifest suma `icons/128.png` como recurso accesible desde los portales (para el avatar del panel); no pide permisos nuevos.

## 0.7.1 (03/12/2026)

- «Contactar responsables» en el Seguimiento de Maru abre directo la página de contactos de esa vacante si la extensión ya los buscó (por el link del aviso de LinkedIn o del ATS, o por empresa y puesto). Sólo abre búsquedas terminadas o en curso: nunca arranca una nueva ni gasta un uso.
- El puente (`bridge.js`) marca el sitio de Maru con la versión de la extensión, para que el Seguimiento sepa si está instalada. Lo que pasa del sitio a la extensión es el link, la empresa y el puesto de la tarjeta; no se manda nada a ningún servidor.
- No pide permisos nuevos.

## 0.7.0 (03/12/2026)

Incluye todo lo de la 0.6.0 (no llegó a publicarse) y suma la sincronización con el Seguimiento de Maru:
- Al completar un formulario, la tarjeta de esa postulación suma el paso «Formulario con la extensión» (`/api/tracking/application` con `stage: "completada"`). No la mueve de estado.
- «Guardar en mi seguimiento» al enviar reconoce la tarjeta de la postulación que armaste en Maru (por el link del aviso o por puesto y empresa) y le suma el mismo paso.
- Los responsables que encuentra «Contactos de la vacante» quedan en la tarjeta (nombre, cargo, rol, link del perfil, la invitación y si ya la enviaste), al terminar la búsqueda y cada vez que invitás a alguien (`/api/tracking/contacts`). Así se ven en Maru desde cualquier navegador.
- Todo pasa sólo con sesión en Maru; sin sesión la extensión funciona igual que antes. No se pide ningún permiso nuevo.

## 0.6.0 (03/12/2026, no publicada)

**Maru aparece sola en los portales.**
- En los portales de empleo autorizados (Greenhouse, Lever, Ashby y el resto de `ats.js`), cuando hay un formulario de postulación aparece una pastilla abajo a la izquierda con «Completar con Maru» y «Contactos en LinkedIn» (`launcher.js`). No lee ni manda nada hasta el clic, y se puede cerrar por página.
- Se registra al vuelo (`chrome.scripting.registerContentScripts`) con los permisos que la persona ya dio. El manifest no suma permisos, así que la actualización no desactiva la extensión.
- En el popup, «Mostrar Maru en todos los portales» pide de una vez los permisos de los portales; «Dejar de mostrarla» los quita.

**Contactos de la vacante, con método** (rutas nuevas `/api/contactos/v2/*`; prompt versionado en `src/lib/contactos-prompts.ts`).
- Lectura completa de la vacante: nivel (IC, Manager, Head/Director, VP+), área, equipo, sedes, con quién coordina, partners, fecha de publicación, idioma de la vacante y país de la empresa.
- Búsquedas en orden, todas filtradas por «Empresa actual»: contactos de 1.er grado, liderazgo del área, equipo y recruiting del área; en puestos de Head o más, también executive/leadership recruiting. Dos búsquedas de posts del último mes.
- Preselección sin IA: descarta ex empleados, inversores y socios que cuela el filtro, y RR. HH. que no recluta (People Systems, HRIS, People Ops, HRBP). Abre hasta 10 perfiles para leer titular, acerca de, experiencia, educación, actividad y contactos en común.
- Ficha por persona: rol (Puede referirte, Líder del área, Probable jefe directo, Equipo, Recruiting, Recruiting de liderazgo), confianza con señales, trayectoria, vínculo con el CV (o «Sin vínculo directo») y ángulo. El 1.er grado va arriba; sin señales no hay «líder».
- Contexto de la búsqueda: antigüedad y competencia, posts del equipo, caminos para que te presenten y orden para usar las 5 notas del mes.
- 5 recomendados y hasta 8 alternativos (verlos no gasta otra búsqueda). «Copiar todo» (markdown) y «Exportar JSON».
- Notas con estructura fija: «Hi <Nombre>, I just applied to <Título>.» + una línea personalizada + cierre fijo («Anything else I can share to help the process, happy to!» / «Si puedo aportar algo más al proceso, ¡con gusto!» / «Se puder ajudar com algo mais no processo, conte comigo!»). El largo (≤200) se valida en código: si no entra, se acorta sólo la línea personalizada; el aviso de que aplicaste y el cierre nunca se cortan.
- Mensajes para cuando acepten (400 a 700, con contador): un logro con números del CV + un vínculo concreto con quien recibe + cierre fijo que dice que ya aplicaste y ofrece referencias, un caso o una llamada corta. A tus contactos de 1.er grado, además, el pedido de referral con «tengo listo un resumen de 3 líneas + CV». Saludos, avisos y cierres son constantes en `src/lib/contactos-mensajes.ts`, no van en el prompt; la IA escribe sólo la línea personalizada y el cuerpo.
- Idioma por persona: vacante en español o portugués → ese idioma; empresa de un país de habla hispana o portuguesa → ese idioma (salvo quien está afuera con perfil en inglés); persona en un país hispano con titular o acerca de en español → español; si no, inglés. Voseo para Argentina y Uruguay, tú neutro para el resto de Latinoamérica, tú peninsular para España; lenguaje neutro en género. Cada ficha muestra el idioma (EN/ES/PT) y se puede cambiar: Maru vuelve a escribir la nota y el mensaje sin gastar otra búsqueda. El idioma de la interfaz de Maru no influye.
- Ritmo humano: pausas de 2,5 a 5,5 segundos entre páginas; si LinkedIn frena las búsquedas, Maru deja de navegar y sigue con lo que leyó.

## 0.5.2 (02/12/2026)

- Contactos filtrados por «Empresa actual» de LinkedIn (id de la empresa guardado un mes). «Rebill.com» coincide con «Rebill».

## 0.5.1 (01/12/2026)

- Usa el CV que ya leyó Maru en el sitio, sin pedirlo de nuevo en la extensión.

## 0.5.0

- Contactos de la vacante en LinkedIn: notas de invitación que la persona revisa y envía.
