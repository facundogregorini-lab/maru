# Cambios de la extensión Maru Coach

No viaja dentro de la extensión (`NOT_SHIPPED` en `src/lib/extensionZip.ts`). El detalle de cada versión y lo que falta probar está en `docs/PENDIENTES.md`.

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
