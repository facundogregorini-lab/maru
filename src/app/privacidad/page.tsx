import type { Metadata } from "next";
import ForgetButton from "@/components/legal/ForgetButton";
import LegalPage from "@/components/legal/LegalPage";

export const metadata: Metadata = {
  title: "Política de privacidad · Maru",
  description: "Qué datos usa Maru, dónde quedan y para qué. Sin cuenta, todo vive en tu navegador.",
};

export default function PrivacidadPage() {
  return (
    <LegalPage title="Privacidad" updated="3 de diciembre de 2026">
      <p>
        Maru está pensada para guardar lo mínimo. Tu perfil, tus búsquedas y tu seguimiento viven en tu navegador y, si ingresás con tu email, también en tu cuenta. Esta página explica qué datos usamos, para qué y dónde quedan.
      </p>

      <h2>Lo que queda en tu navegador</h2>
      <ul>
        <li>El perfil que Maru lee de tu CV, tus preferencias de búsqueda, las búsquedas guardadas o descartadas y tu seguimiento de postulaciones.</li>
        <li>Lo último que armaste en cada herramienta (CV, carta, guion, informe de entrevista), para que no se pierda si recargás la página.</li>
        <li>Se guarda en el almacenamiento local de tu navegador. Lo podés borrar cuando quieras con este botón (también está en Match, «Borrar mis datos») o borrando los datos del sitio.</li>
      </ul>
      <ForgetButton />

      <h2>Lo que se guarda en tu cuenta, si ingresás</h2>
      <ul>
        <li>Para que los veas en cualquier dispositivo, tu perfil, tus preferencias de búsqueda, las búsquedas guardadas o descartadas y tu seguimiento se copian a una base de datos asociada a tu cuenta.</li>
        <li>Lo armado en cada herramienta (CV, carta, guion, informe de entrevista) no se copia: sigue sólo en tu navegador.</li>
        <li>Si borrás tus datos con el botón de arriba mientras estás adentro, se borran también de tu cuenta y de tus otros dispositivos.</li>
      </ul>

      <h2>Lo que se procesa en nuestros servidores, sin guardarse</h2>
      <ul>
        <li>
          Para leer tu CV, analizar un aviso y redactar (CV, respuestas, carta, guion, entrevista, informe y autocompletado), enviamos el contenido necesario a un proveedor de inteligencia artificial
          (Anthropic, con su modelo Claude). Se usa para responder en el momento; Maru no lo guarda en una base de datos.
        </li>
        <li>Para ordenar las búsquedas del match, tu perfil y tus preferencias viajan al servidor y se usan para el ranking; no se registran. Para no repetir el trabajo de la IA cada vez que entrás, guardamos hasta 7 días cómo evaluó cada búsqueda, cifrado con una clave que sale de tu propio perfil: sin tu perfil no se puede leer.</li>
        <li>Para el feedback del video, se envían la transcripción y 3 fotogramas de la toma. El video completo no sale de tu navegador.</li>
        <li>El copiloto de Maru envía tu consulta y el historial visible a la IA. Si dejás activado «Usar mi CV y mi match», también tu CV (sin nombre ni datos de contacto), lo que buscás y tus búsquedas guardadas en este navegador. Podés desactivarlo desde el copiloto. La conversación queda en esta pestaña del navegador y Maru no la guarda en su base.</li>
        <li>Cuando pegás el link de un aviso, nuestro servidor lo lee desde el sitio público donde está publicado.</li>
      </ul>

      <h2>Tu email y tu sesión</h2>
      <ul>
        <li>Ingresás con Google, sin contraseña. Usamos el email verificado que devuelve Google para identificar tu cuenta.</li>
        <li>Al ingresar se guarda una cookie de sesión firmada en tu navegador, que dura hasta 180 días o hasta que salgas.</li>
        <li>
          Si activás las alertas semanales, guardamos en nuestra base tu email, tu perfil y lo que buscás en el match, tus filtros, el porcentaje mínimo y qué búsquedas ya te mandamos. Los usamos sólo para
          armar y enviar ese mail (con Resend). Las apagás desde tu match o con el link de cada mail, sin ingresar.
        </li>
      </ul>

      <h2>Extensión de Chrome</h2>
      <ul>
        <li>Guarda tu perfil y tu CV en el almacenamiento de la extensión, en tu computadora.</li>
        <li>Cuando cargás tu CV, el archivo se envía a Maru y a su proveedor de IA para leerlo.</li>
        <li>Cuando tocás «Completar», envía a Maru y a su proveedor de IA tu perfil, tus datos extra, la dirección y el texto visible de la página y sus campos (también los de formularios de postulación que vienen dentro de la página) para decidir qué va en cada uno. No completa consentimientos ni aceptaciones legales y nunca envía la postulación: eso lo hacés vos.</li>
        <li>
          «Tus datos para formularios» (permisos de trabajo por país, pretensión, disponibilidad, modalidad) se guardan en la extensión, en tu computadora, y viajan con el pedido de completar. Las preguntas
          de igualdad de oportunidades (género, origen, raza, veterano, discapacidad, LGBTQ+) vienen apagadas: si las activás, tus respuestas quedan sólo en la extensión y la extensión elige esa opción en el
          formulario. No se envían a Maru ni a su proveedor de IA.
        </li>
        <li>Si autorizás los portales de empleo (Greenhouse, Lever, Ashby y otros), en sus formularios aparece el botón «Completar con Maru». No lee ni envía nada hasta que lo tocás, y podés quitar ese permiso desde la extensión.</li>
        <li>Cuando tocás el ícono de Maru en Chrome, el panel de Maru se abre en la pestaña que estás viendo. Mira la página para saber si es un aviso o un formulario, pero no envía nada hasta que tocás una acción.</li>
        <li>
          Si preparaste esa postulación en Maru, la extensión la lee desde el sitio de Maru en este mismo navegador (no desde nuestros servidores) y usa tu CV personalizado, tu motivación y las respuestas
          sugeridas. Para adjuntar el CV personalizado, se lo pide a Maru como PDF con tu sesión: Maru lo arma y no lo guarda.
        </li>
        <li>
          Contactos de la vacante (opcional): si tocás «Quién decide» en el panel (o «Contactos de esta vacante en LinkedIn» en el menú) y aceptás el permiso para linkedin.com, la extensión envía a Maru y a su proveedor de IA el texto de la
          vacante para saber qué buscar, hace hasta cinco búsquedas de personas y dos de posts recientes en tu LinkedIn, con tu sesión, en tu navegador y con pausas, abre hasta diez perfiles de
          esa empresa y, para los referidos internos, hasta cuatro listas de tus contactos que conocen a quienes deciden o reclutan. Envía a Maru lo que se ve en esos resultados y perfiles (nombre,
          cargo, ubicación, experiencia, educación, actividad pública y contactos en común) y en esos posts, junto con
          tu perfil sin email ni teléfono, para elegir a quiénes escribirles, armar una ficha por persona y redactar la nota. Las fichas y las notas se guardan en la extensión, en tu computadora. Cuando
          tocás «Preparar invitación», abre el perfil, toca «Conectar» y deja la nota escrita: la invitación la enviás vos. Si tenés la sesión de Maru abierta, los contactos elegidos quedan además en la
          tarjeta de esa postulación en tu seguimiento (nombre, cargo, rol, link del perfil, la nota y si ya le enviaste la invitación), para que los veas desde cualquier dispositivo; se borran con tu
          seguimiento. Maru no guarda en sus servidores el resto de lo que leyó en LinkedIn (búsquedas, perfiles completos, posts) ni tu sesión.
        </li>
        <li>Guarda un identificador al azar de la instalación, sólo para contar los usos gratis del día. Si tenés la sesión de Maru abierta en Chrome, el cupo se cuenta en tu cuenta.</li>
        <li>
          Con la sesión de Maru abierta, al completar un formulario anota en la tarjeta de esa postulación de tu seguimiento que lo completaste con la extensión (empresa, puesto, dirección del aviso y
          fecha), sin cambiarla de estado. Después mira la página (sin enviar nada) para darse cuenta de si enviaste la postulación y ofrecerte pasarla a Postulada. Eso sólo pasa si tocás «Guardar»:
          con sesión, en el seguimiento de tu cuenta; sin sesión, se abre tu seguimiento en Maru.
        </li>
      </ul>

      <h2>Abierto a propuestas y Maru Recruiters</h2>
      <p>
        Si activás «Abierto a propuestas», guardamos en tu cuenta tu experiencia, estudios, aptitudes y lo que buscás para que empresas que usan Maru Recruiters puedan encontrarte. Ven tu nombre de pila con la inicial del apellido, sin tu email, tu teléfono ni tu LinkedIn. Una IA lee tu perfil contra los requisitos de cada búsqueda y no usa edad, género, nacionalidad ni foto. Si una empresa te escribe, el mensaje te llega por mail desde Maru y vos decidís si responder: al responder, la empresa ve tu email. Si apagás la opción, borramos tu registro y tu perfil deja de aparecer en las búsquedas de las empresas.
      </p>
      <p>
        Las empresas que usan Maru Recruiters cargan CVs de sus propios postulantes. Esos datos los trata cada empresa como responsable; Maru los guarda en su cuenta para leerlos y evaluarlos, y los borra cuando la empresa quita al candidato o la búsqueda.
      </p>

      <h2>Dictado por voz</h2>
      <p>
        Cuando dictás o respondés por voz, el reconocimiento lo hace tu navegador. Según el navegador, el audio puede procesarse en los servidores de quien lo fabrica (por ejemplo, Google en Chrome).
      </p>

      <h2>Medición y pagos</h2>
      <ul>
        <li>
          Medimos visitas y el uso de las secciones (Vercel Analytics y PostHog) para saber qué partes de Maru sirven: qué páginas visitás, qué herramienta usás,
          si llegás al límite gratis o elegís un plan. PostHog guarda un identificador al azar en tu navegador para unir esos pasos. No grabamos tu pantalla ni
          registramos tus clics, y no enviamos tu email, tu nombre, tu CV, tus cartas ni nada de lo que escribís.
        </li>
        <li>
          Usamos la etiqueta de Google (Google Ads) para saber qué anuncios nos traen visitas y resultados. La etiqueta guarda cookies de medición publicitaria de
          Google en tu navegador (por ejemplo, el identificador del clic en un anuncio) y le avisa a Google cuando pasan algunos hitos: el primer resultado que
          obtenés con Maru, ver los planes al llegar al límite gratis, iniciar un pago y confirmar una compra (con su importe). No le enviamos tu email, tu nombre,
          tu CV, tus cartas, tus respuestas ni nada de lo que escribís. Podés bloquear o borrar esas cookies desde tu navegador y administrar la publicidad
          personalizada en la configuración de anuncios de tu cuenta de Google.
        </li>
        <li>
          Usamos el píxel de Meta (Facebook e Instagram) con el mismo fin: saber qué anuncios de Meta nos traen visitas y resultados. Guarda cookies de medición
          publicitaria de Meta en tu navegador, registra las páginas que visitás en Maru y le avisa a Meta cuando pasan los mismos hitos de arriba (con el importe en
          el caso de una compra). Esos mismos hitos también se los avisa nuestro servidor a Meta (API de conversiones), con tu dirección IP, tu navegador y las
          cookies de Meta, para que la medición no dependa sólo del navegador. No lee tus formularios ni tus botones, y no le enviamos tu email (tampoco cifrado), tu
          nombre, tu CV, tus cartas ni nada de lo que escribís. Podés
          bloquear o borrar esas cookies desde tu navegador y administrar los anuncios que ves en la configuración de anuncios de tu cuenta de Meta.
        </li>
        <li>Si contratás un plan, Mercado Pago procesa el pago. Maru guarda los identificadores y el estado de la suscripción, el período acreditado y los contadores de uso; nunca ve ni guarda los datos de tu tarjeta.</li>
        <li>El botón de borrar datos elimina perfil, preferencias y seguimiento. Para detener una renovación usá Cancelar renovación en Planes. Los registros de facturación se gestionan por separado a través del contacto del sitio.</li>
      </ul>

      <h2>Tus derechos</h2>
      <p>
        Podés pedirnos acceso, corrección o eliminación de los datos que tengamos sobre vos (tu email y, si ingresaste, lo que se guarda en tu cuenta). Como titular de los datos, tenés los derechos que establece la Ley 25.326 de Protección
        de los Datos Personales. La Agencia de Acceso a la Información Pública es el órgano de control de esa ley.
      </p>
    </LegalPage>
  );
}
