# Cambios de la extensión Maru Coach

No viaja dentro de la extensión (`NOT_SHIPPED` en `src/lib/extensionZip.ts`). El detalle de cada versión y lo que falta probar está en `docs/PENDIENTES.md`.

## 0.6.0 (03/12/2026)

**Maru aparece sola en los portales.**
- En los portales de empleo autorizados (Greenhouse, Lever, Ashby y el resto de `ats.js`), cuando hay un formulario de postulación aparece una pastilla abajo a la izquierda con «Completar con Maru» y «Contactos en LinkedIn» (`launcher.js`). No lee ni manda nada hasta el clic, y se puede cerrar por página.
- Se registra al vuelo (`chrome.scripting.registerContentScripts`) con los permisos que la persona ya dio. El manifest no suma permisos, así que la actualización no desactiva la extensión.
- En el popup, «Mostrar Maru en todos los portales» pide de una vez los permisos de los portales; «Dejar de mostrarla» los quita.

**Contactos de la vacante, con método** (rutas nuevas `/api/contactos/v2/*`; prompt versionado en `src/lib/contactos-prompts.ts`).
- Lectura completa de la vacante: nivel (IC, Manager, Head/Director, VP+), área, equipo, sedes, con quién coordina, partners, fecha de publicación e idioma para escribirle a la empresa.
- Búsquedas en orden, todas filtradas por «Empresa actual»: contactos de 1.er grado, liderazgo del área, equipo y recruiting del área; en puestos de Head o más, también executive/leadership recruiting. Dos búsquedas de posts del último mes.
- Preselección sin IA: descarta ex empleados, inversores y socios que cuela el filtro, y RR. HH. que no recluta (People Systems, HRIS, People Ops, HRBP). Abre hasta 10 perfiles para leer titular, acerca de, experiencia, educación, actividad y contactos en común.
- Ficha por persona: rol (Puede referirte, Líder del área, Probable jefe directo, Equipo, Recruiting, Recruiting de liderazgo), confianza con señales, trayectoria, vínculo con el CV (o «Sin vínculo directo») y ángulo. El 1.er grado va arriba; sin señales no hay «líder».
- Contexto de la búsqueda: antigüedad y competencia, posts del equipo, caminos para que te presenten y orden para usar las 5 notas del mes.
- 5 recomendados y hasta 8 alternativos (verlos no gasta otra búsqueda). «Copiar todo» (markdown) y «Exportar JSON».
- Notas y mensajes: dicen que ya aplicaste al puesto exacto, ofrecen algo concreto según el rol y se escriben en el idioma de la empresa. Nota de hasta 200 caracteres; mensaje de 400 a 700, con contador.
- Ritmo humano: pausas de 2,5 a 5,5 segundos entre páginas; si LinkedIn frena las búsquedas, Maru deja de navegar y sigue con lo que leyó.

## 0.5.2 (02/12/2026)

- Contactos filtrados por «Empresa actual» de LinkedIn (id de la empresa guardado un mes). «Rebill.com» coincide con «Rebill».

## 0.5.1 (01/12/2026)

- Usa el CV que ya leyó Maru en el sitio, sin pedirlo de nuevo en la extensión.

## 0.5.0

- Contactos de la vacante en LinkedIn: notas de invitación que la persona revisa y envía.
