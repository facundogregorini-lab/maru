// Botón de Maru en los portales de empleo (0.6.0). Se carga solo, pero únicamente en los portales para los que la
// persona dio permiso (background.js lo registra con chrome.scripting.registerContentScripts; el manifest no suma
// permisos). Cuando la página muestra un formulario de postulación, aparece una pastilla abajo a la izquierda (a la derecha van los avisos de content.js y los chats de los portales):
// «Completar con Maru» y «Contactos en LinkedIn». No lee ni manda nada hasta que la persona toca un botón.
(() => {
  const VERSION = "0.7.0";
  if (window !== window.top || window.__maruLauncher?.version === VERSION) return;

  const GREEN = "#1c8c4c";
  /** Tras esto sin formulario, se deja de mirar la página (avisos sin formulario, páginas de listado). */
  const WATCH_MS = 2 * 60 * 1000;
  /** Palabras que tiene un formulario de postulación y no un buscador o una newsletter. Igual que background.js. */
  const APPLY_WORDS = /cv|curr[ií]cul|resum[eé]|portfolio|portafolio|linkedin|github|postula|apply|application|experiencia|experience|cover letter|carta|pretensi|salar|disponibilidad|notice/i;
  const FIELD = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), textarea, select";

  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const dismissKey = () => `maru-launcher-cerrado:${location.pathname}`;

  function isShown(el) {
    if (!el || el.closest("[hidden], [aria-hidden='true']")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  /** Texto que acompaña a un campo: su label, aria-label, placeholder y nombre. */
  function fieldText(el) {
    const id = el.getAttribute("id");
    const label = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || el.closest("label");
    return clean([label && label.textContent, el.getAttribute("aria-label"), el.getAttribute("placeholder"), el.getAttribute("name")].filter(Boolean).join(" "));
  }

  /**
   * ¿Hay un formulario de postulación a la vista? Al menos tres campos visibles y alguna señal de postulación: un
   * campo para adjuntar, uno de texto largo o una etiqueta típica (CV, LinkedIn, experiencia…).
   */
  function applicationForm(doc = document) {
    const fields = [...doc.querySelectorAll(FIELD)].filter((el) => el.type === "file" || isShown(el));
    if (fields.length < 3) return false;
    return fields.some((el) => el.type === "file" || el.tagName === "TEXTAREA" || APPLY_WORDS.test(fieldText(el)));
  }

  let host = null;

  function closed() {
    try {
      return sessionStorage.getItem(dismissKey()) === "1";
    } catch {
      return false;
    }
  }

  function send(message) {
    try {
      return chrome.runtime.sendMessage(message);
    } catch {
      // La extensión se actualizó o se quitó: el botón ya no sirve.
      if (host) host.remove();
      return Promise.resolve(null);
    }
  }

  function render() {
    if (host) {
      if (!host.isConnected) document.documentElement.appendChild(host);
      return host;
    }
    host = document.createElement("div");
    host.setAttribute("data-maru-launcher", "");
    host.style.cssText = "position:fixed;z-index:2147483646;left:20px;bottom:20px;";
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = `
      <style>
        .pill { font: 13px/1.3 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #0a0a0a; background: #fff;
          border: 1px solid #e5e7eb; border-radius: 999px; padding: 6px 6px 6px 8px; display: flex; gap: 6px; align-items: center;
          box-shadow: 0 8px 30px rgba(43,36,32,.18); }
        .dot { width: 24px; height: 24px; border-radius: 50%; background: ${GREEN}; color: #fff; display: grid; place-items: center; font-weight: 800; font-size: 12px; flex: none; }
        button { all: unset; cursor: pointer; border-radius: 999px; padding: 6px 12px; font-weight: 600; white-space: nowrap; }
        button:focus-visible { outline: 2px solid ${GREEN}; outline-offset: 2px; }
        .fill { background: ${GREEN}; color: #fff; }
        .contacts { background: #f2f4f5; }
        .close { padding: 4px 6px; color: #75685f; font-size: 16px; line-height: 1; }
        button[disabled] { opacity: .6; cursor: default; }
        .msg { font-size: 12px; color: #c0623a; max-width: 240px; }
        .msg:empty { display: none; }
      </style>
      <div class="pill" role="group" aria-label="Maru">
        <span class="dot" aria-hidden="true">M</span>
        <button class="fill">Completar con Maru</button>
        <button class="contacts">Contactos en LinkedIn</button>
        <span class="msg" role="status"></span>
        <button class="close" aria-label="Ocultar Maru en esta página">×</button>
      </div>`;
    const msg = root.querySelector(".msg");
    const run = async (button, type, busy) => {
      const label = button.textContent;
      button.disabled = true;
      button.textContent = busy;
      msg.textContent = "";
      const result = await send({ type });
      button.disabled = false;
      button.textContent = label;
      // Los errores de «Completar» ya se muestran en la página (content.js); los de contactos, acá.
      if (type === "contacts-tab" && result && result.error) msg.textContent = result.error;
    };
    root.querySelector(".fill").addEventListener("click", (e) => run(e.currentTarget, "fill-tab", "Completando…"));
    root.querySelector(".contacts").addEventListener("click", (e) => run(e.currentTarget, "contacts-tab", "Abriendo…"));
    root.querySelector(".close").addEventListener("click", () => {
      try {
        sessionStorage.setItem(dismissKey(), "1");
      } catch {
        // sin sessionStorage: se oculta sólo hasta recargar
      }
      host.remove();
    });
    document.documentElement.appendChild(host);
    return host;
  }

  /** Muestra la pastilla si hay formulario y la persona no la cerró en esta página. */
  function check() {
    if (closed()) {
      if (host) host.remove();
      return false;
    }
    if (!applicationForm()) return false;
    render();
    return true;
  }

  // Los portales arman el formulario después de cargar (Ashby, Lever) o al cambiar de pestaña sin recargar.
  let timer = 0;
  let lastPath = location.pathname;
  const obs = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (location.pathname !== lastPath) {
        lastPath = location.pathname;
        if (host) host.remove();
      }
      check();
    }, 400);
  });
  check();
  obs.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => obs.disconnect(), WATCH_MS);

  window.__maruLauncher = { version: VERSION, applicationForm, check };
})();
