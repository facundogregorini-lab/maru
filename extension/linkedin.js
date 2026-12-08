// Se inyecta en pestañas de LinkedIn sólo cuando la persona busca contactos de una vacante desde Maru.
// readSearch: lee las tarjetas de una búsqueda de personas (url del perfil y el texto que se ve).
// readCompanySearch y readCompanyId: encuentran la página de la empresa y su id, para buscar con el filtro
// «Empresa actual» (0.5.2).
// readProfile y readPosts (0.6.0): el texto de un perfil (titular, acerca de, experiencia, educación, actividad,
// contactos en común) y los posts de una búsqueda de contenido, para armar la ficha de cada persona.
// comunesUrl (0.8.1): en el perfil, el link «N contactos en común», que lleva a la búsqueda de tus contactos que
// conocen a esa persona (para los referidos internos).
// prepareInvite: en un perfil, toca «Conectar», agrega la nota y resalta «Enviar». Nunca envía la invitación:
// el botón lo aprieta la persona.
(() => {
  const VERSION = "0.8.7";
  if (window.__maruLinkedIn?.version === VERSION) return;

  const GREEN = "#1c8c4c";
  const MAX_CARDS = 10;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || "").replace(/[\s​-‍⁠﻿]+/g, " ").trim();

  async function waitFor(fn, ms) {
    for (let t = 0; t <= ms; t += 250) {
      const v = fn();
      if (v) return v;
      await sleep(250);
    }
    return null;
  }

  /** Perfil sin query ni subpáginas: https://www.linkedin.com/in/<slug>/. "" si no es un perfil. Igual que src/lib/contactos.ts. */
  function profileUrl(raw) {
    let u;
    try {
      u = new URL(raw, location.href);
    } catch {
      return "";
    }
    if (u.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(u.hostname)) return "";
    const m = u.pathname.match(/^\/in\/([^/]+)/);
    // Los ids de miembro (ACoAA…) distinguen mayúsculas; los slugs, no.
    return m ? `https://www.linkedin.com/in/${/^ACo/.test(m[1]) ? m[1] : m[1].toLowerCase()}/` : "";
  }

  /** LinkedIn pide ingresar: la búsqueda no sirve. */
  const loginWall = () => /^\/(login|authwall|checkpoint|uas\/login|signup)/.test(location.pathname);

  /**
   * LinkedIn frenó las búsquedas (límite de uso comercial de las cuentas gratis o actividad inusual). Maru deja de
   * navegar y sigue con lo que ya leyó.
   */
  const LIMIT_TEXT = /l[ií]mite (de uso comercial|de b[uú]squedas)|commercial use limit|reached the (monthly )?limit|actividad inusual|unusual activity|too many requests|demasiadas solicitudes/i;
  const limitWall = () => LIMIT_TEXT.test(clean((document.querySelector("main") || document.body || {}).textContent || "").slice(0, 4000));

  /** Texto visible de un elemento, en una línea, sin renglones repetidos (LinkedIn duplica textos para lectores de pantalla). */
  function textOf(el) {
    const raw = typeof el.innerText === "string" && el.innerText ? el.innerText : el.textContent || "";
    const lines = [];
    for (const line of raw.split("\n").map(clean)) if (line && line !== lines[lines.length - 1]) lines.push(line);
    return lines.join(" · ").slice(0, 600);
  }

  function isShown(el) {
    if (!el || el.closest("[hidden], [aria-hidden='true']")) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  const CARD = 'li, [role="listitem"], [data-chameleon-result-urn], [data-view-name="search-entity-result-universal-template"]';

  /** Tarjeta de un resultado: el contenedor de la lista o, si no hay, el ancestro con texto suficiente. */
  function cardOf(a, root) {
    const card = a.closest(CARD);
    if (card && root.contains(card)) return card;
    let el = a;
    for (let i = 0; i < 6 && el.parentElement && el.parentElement !== root; i++) {
      el = el.parentElement;
      if (clean(el.textContent).length > 40) return el;
    }
    return el;
  }

  function cards() {
    const root = document.querySelector("main") || document.body;
    const byCard = new Map();
    for (const a of root.querySelectorAll('a[href*="/in/"]')) {
      const url = profileUrl(a.getAttribute("href"));
      if (!url) continue;
      const card = cardOf(a, root);
      // El primer perfil de cada tarjeta es el de la persona; los demás suelen ser conexiones en común.
      if (!byCard.has(card)) byCard.set(card, url);
    }
    const seen = new Set();
    const out = [];
    for (const [card, url] of byCard) {
      if (seen.has(url)) continue;
      const texto = textOf(card);
      if (texto.length < 8) continue;
      seen.add(url);
      out.push({ url, texto });
      if (out.length === MAX_CARDS) break;
    }
    return out;
  }

  // «No se han encontrado resultados» es el texto de LinkedIn en español (visto el 02/12/2026 con el filtro de empresa).
  const NO_RESULTS = /no (se encontraron|se han encontrado|hay|encontramos) resultados|no results found|ningún resultado/i;

  /** Tarjetas de la búsqueda de personas abierta. Espera a que LinkedIn las dibuje. */
  async function readSearch(ms = 10000) {
    if (loginWall()) return { login: true, cards: [] };
    const found = await waitFor(() => {
      const list = cards();
      if (list.length) return list;
      const text = clean((document.querySelector("main") || document.body).textContent);
      return NO_RESULTS.test(text) || LIMIT_TEXT.test(text) ? [] : null;
    }, ms);
    // timeout: LinkedIn no terminó de dibujar (pasa en pestañas en segundo plano); [] con «sin resultados» no es timeout.
    return { login: loginWall(), cards: found || [], timeout: found === null, ...(limitWall() ? { limit: true } : {}) };
  }

  /* ---------- Perfil completo (0.6.0) ---------- */

  /** Secciones del perfil que sirven para la ficha y cuánto texto se toma de cada una. */
  const SECTIONS = [
    [/^(acerca de|about|info)/i, "Acerca de", 1200],
    [/^(experiencia|experience)/i, "Experiencia", 2600],
    [/^(educaci[oó]n|education|formaci[oó]n)/i, "Educación", 600],
    [/^(actividad|activity)/i, "Actividad reciente", 1200],
  ];

  /** Texto de un elemento conservando los renglones, sin repetidos seguidos. */
  function linesOf(el, max) {
    const raw = typeof el.innerText === "string" && el.innerText ? el.innerText : el.textContent || "";
    const lines = [];
    for (const line of raw.split("\n").map(clean)) if (line && line !== lines[lines.length - 1]) lines.push(line);
    const text = lines.join("\n");
    return text.length > max ? `${text.slice(0, max)}…` : text;
  }

  /** LinkedIn dibuja las secciones del perfil a medida que se baja: se baja de a poco, como una persona. */
  /**
   * Lo que se desplaza en la página: desde diciembre de 2026 el perfil se desplaza dentro de `main`, no en la ventana,
   * y las secciones de abajo (Experiencia, Educación) sólo se dibujan al pasar por ellas.
   */
  function scroller() {
    const main = document.querySelector("main");
    if (main && main.scrollHeight > main.clientHeight + 50 && /(auto|scroll)/.test(getComputedStyle(main).overflowY)) return main;
    return document.scrollingElement || document.documentElement;
  }

  /** Baja de a poco hasta el final (o `steps` pasos), para que LinkedIn dibuje las secciones, y vuelve arriba. */
  async function scrollThrough(steps = 16) {
    const el = scroller();
    for (let i = 0; i < steps; i++) {
      el.scrollTop += Math.max(400, (el.clientHeight || window.innerHeight || 800) * 0.8);
      await sleep(450 + Math.random() * 250);
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 10) break;
    }
    el.scrollTop = 0;
  }

  /**
   * El perfil abierto, en texto: la tarjeta de arriba (nombre, titular, ubicación, contactos en común) y las secciones
   * Acerca de, Experiencia, Educación y Actividad. `creador`: el botón principal es «Seguir» (modo creador), así que
   * «Conectar» está dentro de «Más» (prepareInvite lo busca ahí).
   */
  async function readProfile(ms = 10000) {
    if (loginWall()) return { login: true, texto: "" };
    const top = await waitFor(topCard, ms);
    if (!top) return { login: loginWall(), texto: "", timeout: true, ...(limitWall() ? { limit: true } : {}) };
    await scrollThrough();
    const parts = [linesOf(top, 900)];
    for (const [test, title, max] of SECTIONS) {
      const section = [...document.querySelectorAll("main section")].find((sec) => {
        const h = sec.querySelector("h2, h3");
        return h && test.test(clean(h.textContent));
      });
      if (!section) continue;
      // Sin el título de la sección (LinkedIn lo repite para lectores de pantalla).
      const head = clean(section.querySelector("h2, h3").textContent);
      let body = linesOf(section, max + head.length * 2);
      while (head && body.startsWith(head)) body = body.slice(head.length).replace(/^\s+/, "");
      body = body.slice(0, max);
      if (body) parts.push(`## ${title}\n${body}`);
    }
    const buttons = clickable(top).map(label);
    const creador = buttons.some((l) => /^(seguir|follow)$/i.test(l)) && !buttons.some(isConnect);
    const comunes = comunesUrl(top);
    return { login: false, texto: parts.join("\n\n").slice(0, 6000), creador, ...(comunes ? { comunesUrl: comunes } : {}) };
  }

  /**
   * Link de «contactos en común» de la tarjeta de arriba: una búsqueda de personas filtrada por tu red y por
   * «conectado con» esta persona (connectionOf o facetConnectionOf). "" si no hay contactos en común.
   */
  function comunesUrl(top) {
    for (const a of top.querySelectorAll('a[href*="onnectionOf"]')) {
      let u;
      try {
        u = new URL(a.getAttribute("href"), location.href);
      } catch {
        continue;
      }
      if (u.protocol === "https:" && /(^|\.)linkedin\.com$/i.test(u.hostname) && u.pathname.startsWith("/search/results/people")) return u.href;
    }
    return "";
  }

  /* ---------- Posts (búsqueda de contenido, 0.6.0) ---------- */

  const POST = '[data-urn*="activity"], [data-id*="activity"], [data-view-name="feed-full-update"], .feed-shared-update-v2, [role="article"]';
  /** Antigüedad como la muestra LinkedIn: «3 d», «2 sem», «1 mes», «5h», «2w», «3mo», «1 año». */
  const AGE = /(?:^|[^\d])(\d{1,2}\s?(?:min|h|d|sem|semanas?|mes(?:es)?|a(?:ño|ños)?|w|mo|yr|y)\b\.?)/i;
  const MAX_POSTS = 10;

  /** Los posts de la búsqueda de contenido abierta: autor, su perfil, el texto y la antigüedad. */
  async function readPosts(ms = 10000) {
    if (loginWall()) return { login: true, posts: [] };
    const found = await waitFor(() => {
      const root = document.querySelector("main") || document.body;
      const list = [...root.querySelectorAll(POST)].filter((el) => !el.parentElement || !el.parentElement.closest(POST));
      if (list.length) return list;
      const text = clean(root.textContent);
      return NO_RESULTS.test(text) || LIMIT_TEXT.test(text) ? [] : null;
    }, ms);
    const posts = [];
    for (const el of found || []) {
      const author = [...el.querySelectorAll('a[href*="/in/"], a[href*="/company/"]')].find((a) => clean(a.innerText || a.textContent));
      const texto = textOf(el).slice(0, 1200);
      if (!author || texto.length < 30) continue;
      const age = texto.match(AGE);
      posts.push({
        autor: clean((author.innerText || author.textContent || "").split("\n")[0]).slice(0, 200),
        autorUrl: profileUrl(author.getAttribute("href")) || "",
        texto,
        antiguedad: age ? clean(age[1]) : "",
      });
      if (posts.length === MAX_POSTS) break;
    }
    return { login: loginWall(), posts, timeout: found === null, ...(limitWall() ? { limit: true } : {}) };
  }

  /* ---------- Invitación con nota ---------- */

  const label = (el) => clean(el.getAttribute("aria-label") || (typeof el.innerText === "string" && el.innerText) || el.textContent);
  const CONNECT_TEXT = /^(conectar|connect)$/i;
  // «Invitar a X a conectar», «Invite X to connect» y, desde diciembre de 2026, «Invita a X a conectar».
  const CONNECT_LABEL = /\b(invitar|invita|invite)\b.*\b(conectar|connect)/i;
  const PENDING = /^(pendiente|pending)\b/i;
  const MESSAGE = /^(enviar mensaje|mensaje|message)\b/i;
  const MORE = /^(más|more)( acciones| actions)?$/i;
  const ADD_NOTE = /(añadir|agregar) (una )?nota|add a note/i;
  const SEND_WITHOUT = /sin (una )?nota|without (a )?note/i;
  const SEND = /^(enviar|send)( invitación| invitation| ahora| now)?$/i;

  const clickable = (scope) => [...scope.querySelectorAll('button, a[role="button"], div[role="button"], [role="menuitem"], a[aria-label]')].filter(isShown);
  const find = (scope, test) => clickable(scope).find((el) => test(label(el)));
  const isConnect = (l) => CONNECT_TEXT.test(l) || CONNECT_LABEL.test(l);

  /** Opción de un menú desplegable abierto (el de «Más»), sin mirar el resto de la página: ahí hay botones de otras personas. */
  const inMenu = (test) => {
    for (const menu of document.querySelectorAll('[role="menu"], .artdeco-dropdown__content--is-open')) {
      const hit = find(menu, test);
      if (hit) return hit;
    }
    return null;
  };

  /** La tarjeta de arriba del perfil: la sección con el nombre (h1). */
  /**
   * La tarjeta de arriba del perfil, o null si LinkedIn todavía no la dibujó. Hasta noviembre de 2026 el nombre era el
   * único h1 de la página; desde diciembre (visto el 08/12/2026) es un h2 dentro de la sección de arriba y no hay h1.
   * Se busca la sección más chica con el nombre del título de la pestaña («Paulo Pachi | LinkedIn») o, si no, la que
   * tiene «Información de contacto» o el link de contactos en común.
   */
  function topCard() {
    const main = document.querySelector("main");
    if (!main) return null;
    const h1 = main.querySelector("h1");
    if (h1) return h1.closest("section") || main;
    const name = clean(document.title.replace(/^\(\d+\)\s*/, "").split("|")[0]);
    const heads = [...main.querySelectorAll("section h2")];
    const head =
      heads.find((h) => name && clean(h.textContent) === name) ||
      heads.find((h) => {
        const s = h.closest("section");
        return s && s.querySelector('a[href*="overlay/contact-info"], a[href*="onnectionOf"]');
      });
    return head ? head.closest("section") : null;
  }

  const dialog = () => [...document.querySelectorAll('[role="dialog"], [role="alertdialog"]')].find(isShown) || null;

  function highlight(el) {
    el.style.outline = `3px solid ${GREEN}`;
    el.style.outlineOffset = "2px";
    if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
    el.focus();
  }

  /** Avisa a Maru cuando la persona aprieta «Enviar», para marcar el contacto como invitado. Maru no lo aprieta. */
  function onSend(btn) {
    btn.addEventListener(
      "click",
      () => {
        try {
          if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) chrome.runtime.sendMessage({ type: "contact-invited", url: profileUrl(location.href) }).catch(() => {});
        } catch {
          // la extensión se actualizó o se quitó: no pasa nada
        }
      },
      { once: true },
    );
  }

  function setText(el, value) {
    const proto = Object.getPrototypeOf(el);
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    el.focus();
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  /** Recorta la nota al tope del campo (200 en cuentas gratis), en el último espacio. */
  function fit(note, max) {
    if (!max || note.length <= max) return note;
    const cut = note.slice(0, max);
    const space = cut.lastIndexOf(" ");
    return space > max * 0.6 ? cut.slice(0, space) : cut;
  }

  /**
   * En el perfil abierto: «Conectar» (o «Más» → «Conectar»), «Añadir una nota», la nota y «Enviar» resaltado.
   * Devuelve el estado para el aviso: nota_lista, limite_notas, pendiente, conectado, sin_boton, sin_dialogo o login.
   */
  async function prepareInvite(note, ms = 10000) {
    if (loginWall()) return { estado: "login" };
    const top = await waitFor(topCard, ms);
    if (!top) return { estado: "sin_boton" };

    if (find(top, (l) => PENDING.test(l))) return { estado: "pendiente" };
    let connect = find(top, isConnect);
    if (!connect) {
      const more = find(top, (l) => MORE.test(l));
      if (more) {
        more.click();
        connect = await waitFor(() => find(top, isConnect) || inMenu(isConnect), 2000);
        if (!connect && (find(top, (l) => PENDING.test(l)) || inMenu((l) => PENDING.test(l)))) return { estado: "pendiente" };
      }
    }
    if (!connect) return { estado: find(top, (l) => MESSAGE.test(l)) ? "conectado" : "sin_boton" };

    connect.click();
    const box = await waitFor(dialog, 5000);
    if (!box) return { estado: "sin_dialogo" };

    let area = box.querySelector("textarea");
    if (!area) {
      const add = find(box, (l) => ADD_NOTE.test(l));
      if (add) {
        add.click();
        area = await waitFor(() => (dialog() || document).querySelector('[role="dialog"] textarea, [role="alertdialog"] textarea'), 3000);
      }
    }
    const current = dialog() || box;
    if (!area) {
      // Sin campo de nota: en cuentas gratis, LinkedIn ofrece Premium cuando se terminan las 5 notas del mes.
      const without = find(current, (l) => SEND_WITHOUT.test(l));
      if (without) {
        highlight(without);
        onSend(without);
      }
      return { estado: "limite_notas" };
    }

    const max = Number(area.getAttribute("maxlength")) || 0;
    const text = fit(String(note || ""), max);
    setText(area, text);
    const send = find(current, (l) => SEND.test(l) && !SEND_WITHOUT.test(l));
    if (send) {
      highlight(send);
      onSend(send);
    }
    return { estado: "nota_lista", recortada: text.length < String(note || "").length };
  }

  /* ---------- Empresa (para el filtro «Empresa actual») ---------- */

  /** Nombre de empresa comparable: sin mayúsculas, tildes, signos ni forma societaria. */
  function companyKey(name) {
    let key = clean(name)
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      // «Rebill» figura en LinkedIn como «Rebill.com» (visto el 02/12/2026): se ignora la terminación de dominio.
      .replace(/\.(com|io|ai|co|app|net|org|dev|tech|la|ar|mx|br|cl|uy|es)(\.[a-z]{2})?$/, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const SUFFIX = / (inc|llc|ltd|limited|corp|corporation|gmbh|plc|pbc|sa|s a|sas|s a s|srl|s r l|sau|s a u|sl|s l)$/;
    while (SUFFIX.test(key)) key = key.replace(SUFFIX, "");
    return key;
  }

  /** Página de empresa de LinkedIn (https://www.linkedin.com/company/<slug>/) o "". */
  function companyUrl(raw) {
    let u;
    try {
      u = new URL(raw, location.href);
    } catch {
      return "";
    }
    if (u.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(u.hostname)) return "";
    const m = u.pathname.match(/^\/company\/([^/]+)/);
    return m ? `https://www.linkedin.com/company/${m[1].toLowerCase()}/` : "";
  }

  /**
   * En la búsqueda de empresas, el primer resultado, si se llama como la empresa de la vacante. Sólo el primero:
   * hay homónimas (con «Anthropic» el segundo resultado es un fondo de inversión, también «Anthropic») y es mejor
   * volver a la búsqueda por palabras que filtrar por otra empresa. El id no se lee de acá: en la tarjeta sólo
   * aparece en links personalizados («N personas de tu institución…»), así que se saca de la página de la empresa.
   */
  async function readCompanySearch(empresa, ms = 10000) {
    if (loginWall()) return { login: true, url: null };
    const want = companyKey(empresa);
    const found = await waitFor(() => {
      const root = document.querySelector("main") || document.body;
      // El logo también es un link a la empresa, sin texto: el primero con nombre es el del primer resultado.
      const first = [...root.querySelectorAll('a[href*="/company/"]')].find((a) => companyUrl(a.getAttribute("href")) && clean(a.innerText || a.textContent));
      if (!first) return NO_RESULTS.test(clean(root.textContent)) ? { url: null } : null;
      const name = clean((first.innerText || first.textContent || "").split("\n")[0]);
      return { url: want && companyKey(name) === want ? companyUrl(first.getAttribute("href")) : null };
    }, ms);
    return { login: loginWall(), url: found ? found.url : null, timeout: found === null };
  }

  /** Id numérico de la empresa abierta (el que usa el filtro currentCompany). */
  function companyIdHere() {
    // La tarjeta de arriba de la página: id/componentkey "pages.topCard.<id>" (visto el 02/12/2026).
    for (const el of document.querySelectorAll('[componentkey^="pages."], [id^="pages."]')) {
      const m = `${el.getAttribute("componentkey") || ""} ${el.id || ""}`.match(/pages\.(?:topCard|section\.StickyTopCard)\.(\d+)/);
      if (m) return m[1];
    }
    // El link «N empleados» lleva a la búsqueda de personas ya filtrada.
    for (const a of document.querySelectorAll('a[href*="currentCompany"]')) {
      let href = a.getAttribute("href") || "";
      try {
        href = decodeURIComponent(href);
      } catch {
        /* se usa tal cual */
      }
      const m = href.match(/currentCompany=\[?"?(\d+)/);
      if (m) return m[1];
    }
    const m = document.documentElement.innerHTML.match(/urn:li:(?:fsd_company|organization|company):(\d+)/);
    return m ? m[1] : null;
  }

  async function readCompanyId(ms = 10000) {
    if (loginWall()) return { login: true, id: null };
    const id = await waitFor(companyIdHere, ms);
    return { login: loginWall(), id: id || null, timeout: !id };
  }

  window.__maruLinkedIn = { version: VERSION, profileUrl, readSearch, readProfile, readPosts, readCompanySearch, readCompanyId, companyKey, prepareInvite };
})();
