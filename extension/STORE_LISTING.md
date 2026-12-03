# Ficha de la Chrome Web Store

Material para publicar Maru Coach en la Chrome Web Store. El paquete se arma con `npm run ext:pack`, que deja el zip en `dist/`. Las capturas salen de `npm run ext:screenshots`, que las guarda en `extension/store/`. Ni este archivo ni `store/` viajan dentro de la extensión.

## Datos básicos

- **Nombre:** Maru Coach: completá postulaciones con tu CV
- **Resumen (132 caracteres máx.):** Completá formularios de postulación con tu CV en un clic. Verde: copiado de tu CV. Amarillo: redactado por Maru. Vos enviás.
- **Categoría:** Productividad (alternativa: Herramientas)
- **Idioma principal:** Español (Latinoamérica)
- **Sitio:** https://www.marucoach.com/extension
- **Política de privacidad:** https://www.marucoach.com/privacidad
- **Soporte:** el email de contacto de `NEXT_PUBLIC_CONTACT_EMAIL`

## Descripción

> Cargá tu CV una vez y Maru completa los formularios de postulación por vos: Greenhouse, Lever, Ashby, HiringRoom y muchos otros.
>
> - **Verde** es lo que copiamos de tu CV, tal cual. **Amarillo** es lo que Maru redactó o dedujo: revisalo antes de enviar.
> - Si preparaste la postulación en Maru, usamos tu CV personalizado para esa vacante y tu motivación, con tus palabras.
> - Nunca enviamos el formulario: lo revisás y lo enviás vos.
> - No completamos consentimientos ni declaraciones juradas. Las preguntas de igualdad de oportunidades (género, origen, veterano, discapacidad) sólo si las activás en «Tus datos para formularios»: tus respuestas quedan en tu navegador y nunca se envían a Maru.
> - No inventamos datos. Si algo no está en tu CV, lo dejamos vacío.
> - Cuando enviás, te ofrecemos guardar la postulación en tu seguimiento de Maru.
> - **En los portales que autorices,** Maru aparece sola a la derecha del aviso y del formulario: el match, tus datos, el CV que se adjunta, la carta y cuántos obligatorios te faltan.
> - **Tus datos para formularios:** permisos de trabajo por país, pretensión, disponibilidad y modalidad, cargados una vez.
> - **Contactos de la vacante:** Maru busca en tu LinkedIn a quienes deciden, a quienes reclutan para ese nivel y a quienes te pueden referir: tus contactos que conocen a quien decide o a recruiting, tus contactos en la empresa y pares del equipo. Te arma una ficha por persona (rol, señales, trayectoria y qué tienen en común con vos) y te deja cada invitación o mensaje escrito. Lo enviás vos.
>
> Plan gratis: 4 autocompletados y 3 búsquedas de contactos por día.

## Justificación de permisos

| Permiso | Para qué |
|---|---|
| `activeTab` | Acceso sólo a la pestaña donde la persona abre Maru: clic en el ícono o Alt+Shift+M. Ahí se leen los campos del formulario y se completan. Se pierde al cambiar de página. |
| `scripting` | Inyectar el script que lee y completa el formulario, y que muestra los avisos de Maru, en esa pestaña y sólo cuando la persona lo pide. Desde la 0.6.0, además, registrar el botón «Completar con Maru» (`launcher.js`) sólo en los portales de empleo para los que la persona ya dio permiso (`registerContentScripts`): el botón no lee ni manda nada hasta que la persona lo toca. |
| `storage` | Guardar en la computadora el perfil, el CV para adjuntar, tus datos para formularios (desde la 0.8.0, también las respuestas opcionales de igualdad de oportunidades, que no salen del navegador), el cupo del día y las postulaciones preparadas en Maru. `storage.session` guarda, mientras dura la sesión del navegador, qué pestaña se completó, para ofrecer guardarla en el seguimiento. |
| `host_permissions`: `www.marucoach.com`, `marucoach.com` | La API de Maru (completar, leer el CV, imprimir el CV personalizado, seguimiento) y el puente que lee, en el mismo navegador, las postulaciones preparadas en marucoach.com y el último CV que la persona cargó ahí (desde la 0.5.1), para no pedírselo de nuevo en la extensión. |
| `optional_host_permissions`: 25 ATS (greenhouse.io, lever.co, ashbyhq.com, myworkdayjobs.com…) | Muchos formularios vienen en un iframe de un ATS dentro de la web de la empresa, y activeTab no alcanza para ese iframe. Si Maru detecta uno, pide permiso para ese dominio en el momento, con el clic de la persona en «Completar». Desde la 0.6.0, la persona también puede tocar «Mostrar Maru en todos los portales» en el popup para darlos juntos: así el botón de Maru aparece en el formulario de esos portales. Nunca se piden al instalar, y «Dejar de mostrarla» los quita. |
| `optional_host_permissions`: `www.linkedin.com` | Sólo si la persona toca «Contactos de esta vacante en LinkedIn» y acepta el permiso en ese momento. La extensión busca la empresa de la vacante en el LinkedIn de la persona (su sesión, en su navegador) y abre su página para leer su identificador (desde la 0.5.2, para filtrar las búsquedas por «Empresa actual»; queda guardado en el navegador un mes), hace hasta cinco búsquedas de personas y dos de posts del último mes, lee los resultados visibles, abre hasta diez perfiles de la empresa para leer su titular, experiencia, educación y actividad (desde la 0.6.0, con pausas de varios segundos entre páginas), abre la lista de contactos en común de hasta dos líderes y dos recruiters de esos perfiles (desde la 0.8.1, para los referidos internos) y, cuando la persona toca «Preparar invitación», abre ese perfil, toca «Conectar» y escribe la nota. Nunca envía la invitación ni mensajes: el botón «Enviar» lo aprieta la persona. No hace nada en LinkedIn por su cuenta ni en segundo plano. |

**¿Usa código remoto?** No. Todo el código va en el paquete: no hay `eval`, `new Function` ni scripts externos, y un test lo controla. Maru sólo devuelve datos (qué valor va en cada campo).

## Prácticas de datos (formulario de la Store)

| Tipo de dato | ¿Se recopila? | Detalle |
|---|---|---|
| Información de identificación personal | Sí | Nombre, email, teléfono y links del CV, para completar los campos. |
| Información de salud | No | Desde la 0.8.0, si la persona lo activa, su respuesta a «¿Tenés alguna discapacidad?» queda guardada sólo en el navegador para elegir esa opción en el formulario. No se envía a Maru ni a nadie. |
| Información financiera y de pago | No | La pretensión salarial sólo se usa si la persona la carga en «Tus datos para formularios». |
| Información de autenticación | No | La extensión no guarda contraseñas. Usa la sesión de Maru, si existe, para contar el cupo. |
| Comunicaciones personales | No | — |
| Ubicación | No | Sólo la ciudad o el país que figuran en el CV. |
| Historial web | No | Sólo la dirección de la página que se completa, cuando la persona lo pide. |
| Actividad del usuario | No | No registra clics ni teclas. Después de completar, mira la página sólo para detectar si la postulación se envió. Con sesión de Maru, anota en el seguimiento de la cuenta que esa postulación se completó con la extensión (desde la 0.7.0). |
| Contenido del sitio web | Sí | El texto visible y los campos del formulario que se completa, para decidir qué va en cada uno. Con «Contactos de esta vacante», el texto de la vacante, el nombre, cargo y link de perfil de los resultados de búsqueda de LinkedIn, el texto público de hasta diez perfiles de esa empresa y de posts recientes sobre la vacante, y desde la 0.8.1 el nombre, cargo y link de los contactos de la persona que conocen a esos líderes o recruiters. Desde la 0.7.0, con sesión de Maru, el nombre, cargo, rol y link de perfil de los contactos elegidos, la nota y si ya se envió la invitación quedan en el seguimiento de la cuenta de la persona. |

Certificaciones:

- No se venden ni se transfieren datos a terceros, salvo al proveedor de IA que procesa el pedido.
- No se usan para fines ajenos a la función principal.
- No se usan para evaluar solvencia ni para préstamos.

## Antes de subir

1. `npm run ext:screenshots` si cambió el popup, y después `npm run ext:pack`.
2. Subir `dist/maru-extension-<versión>-store.zip` en el panel de la Store y completar la ficha con este archivo.
3. Publicada el 22/10/2026 (0.4.1): https://chromewebstore.google.com/detail/aikhpbjdjeojlpdkhkonmionghpnmkei. El link está en `EXTENSION_STORE_URL` (`src/lib/extensionVersion.ts`) y lo usan la home y `/extension`. Link corto para compartir: https://www.marucoach.com/chrome. Para una versión nueva alcanza con subir el zip en el panel: el link no cambia.
4. Las instalaciones de la Store mandan `X-Maru-Source: store`, así que el aviso de versión vieja no les pide bajar el zip.
