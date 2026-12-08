// Panel de Maru en los portales de empleo (0.7.2, rediseñado en la 0.8.0; antes, una pastilla abajo a la izquierda). Se carga solo, pero
// únicamente en los portales para los que la persona dio permiso (background.js lo registra con
// chrome.scripting.registerContentScripts; el manifest no suma permisos).
// Aparece en el aviso (Overview) y en el formulario (Application), a la derecha: se abre solo una vez por aviso y, si
// la persona lo cierra, queda una pestaña fija en el borde. No lee el formulario ni manda nada hasta un clic: la vista
// previa se arma con lo que hay en la página, sin gastar un uso.
(() => {
  const VERSION = "0.8.6";
  if (window !== window.top || window.__maruLauncher?.version === VERSION) return;
  if (window.__maruLauncher && typeof window.__maruLauncher.destroy === "function") window.__maruLauncher.destroy();

  /** Palabras que tiene un formulario de postulación y no un buscador o una newsletter. Igual que background.js. */
  const APPLY_WORDS = /cv|curr[ií]cul|resum[eé]|portfolio|portafolio|linkedin|github|postula|apply|application|experiencia|experience|cover letter|carta|pretensi|salar|disponibilidad|notice/i;
  /** Botón o link para ir al formulario desde el aviso. */
  const APPLY_TEXT = /^\s*(apply(\s+(now|for\s+this\s+(job|position|role)|here))?|application|postular(me|se)?|aplicar|quiero\s+postularme|postulate|enviar\s+(mi\s+)?cv|solicitar|candidatar-se|candidatarme)\s*$/i;
  const FIELD = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), textarea, select";
  /** Rutas de aviso en los portales conocidos (para mostrar el panel antes del formulario). */
  const JOB_PATHS = [
    /greenhouse\.io\/.+\/jobs\/\d+/,
    /lever\.co\/[^/]+\/[0-9a-f-]{36}/i,
    /ashbyhq\.com\/[^/]+\/[0-9a-f-]{36}/i,
    /workable\.com\/.*(\/j\/|\/jobs?\/)/,
    /myworkdayjobs\.com\/.*\/job\//,
    /smartrecruiters\.com\/[^/]+\/\d+/,
    /teamtailor\.com\/jobs\/\d+/,
    /bamboohr\.com\/careers\/\d+/,
    /recruitee\.com\/o\//,
    /breezy\.hr\/p\//,
    /personio\.(de|com)\/job\/\d+/,
    /gupy\.io\/jobs\/\d+/,
    /jobvite\.com\/.+\/job\//,
    /icims\.com\/jobs\/\d+/,
    /hiringroom\.com\/jobs\//,
    /pinpointhq\.com\/(en\/)?postings\//,
    /applytojob\.com\/apply\//,
    /(bumeran|zonajobs)\.com\.ar\/empleos\/.+\.html/,
    /computrabajo\.com\/ofertas-de-trabajo\//,
  ];

  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  /** Un mismo aviso en Overview y en Application: sin el paso del formulario al final. */
  const jobPath = () => location.pathname.replace(/\/(application|apply|aplicar|postular)\/?$/i, "").replace(/\/+$/, "");
  const closedKey = () => `maru-panel-cerrado:${jobPath()}`;
  const pendingKey = () => `maru-panel-preview:${jobPath()}`;
  const session = {
    get: (k) => {
      try {
        return sessionStorage.getItem(k);
      } catch {
        return null;
      }
    },
    set: (k, v) => {
      try {
        if (v === null) sessionStorage.removeItem(k);
        else sessionStorage.setItem(k, v);
      } catch {
        // sin sessionStorage: vale hasta recargar
      }
    },
  };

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
    const fields = [...doc.querySelectorAll(FIELD)].filter((el) => !host || !host.contains(el)).filter((el) => el.type === "file" || isShown(el));
    if (fields.length < 3) return false;
    return fields.some((el) => el.type === "file" || el.tagName === "TEXTAREA" || APPLY_WORDS.test(fieldText(el)));
  }

  /** Datos del aviso publicados para buscadores (schema.org JobPosting), si la página los tiene. */
  function jobPosting() {
    for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const data = JSON.parse(s.textContent || "");
        const list = Array.isArray(data) ? data : data && data["@graph"] ? data["@graph"] : [data];
        const job = list.find((d) => d && (d["@type"] === "JobPosting" || (Array.isArray(d["@type"]) && d["@type"].includes("JobPosting"))));
        if (job) return { title: clean(job.title), company: clean(job.hiringOrganization && (job.hiringOrganization.name || job.hiringOrganization)) };
      } catch {
        // JSON inválido: se ignora
      }
    }
    return null;
  }

  /** El botón o link que lleva al formulario, si se ve en la página. */
  function applyControl() {
    return [...document.querySelectorAll("a, button, [role='button'], [role='tab']")].find((el) => (!host || !host.contains(el)) && isShown(el) && APPLY_TEXT.test(clean(el.textContent)));
  }

  /** ¿Es la página de un aviso? Por la ruta del portal, por los datos para buscadores o por un título con «Postularme». */
  function jobPage() {
    const url = `${location.host}${location.pathname}`;
    if (JOB_PATHS.some((re) => re.test(url))) return true;
    if (jobPosting()) return true;
    return !!document.querySelector("h1") && !!applyControl();
  }

  /** Puesto y empresa como los muestra la página (el panel los cambia por los de la postulación de Maru, si hay). */
  function pageJob() {
    const ld = jobPosting();
    const h1 = clean(document.querySelector("h1") && document.querySelector("h1").textContent);
    let company = ld && ld.company;
    if (!company) {
      const parts = location.pathname.split("/").filter(Boolean);
      const byPath = /greenhouse|lever|ashby|workable|recruitee|breezy|smartrecruiters/.test(location.host) ? parts[0] || "" : location.host.replace(/^(www|jobs|careers|apply|boards|job-boards)\./, "").split(".")[0];
      company = byPath.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    }
    return { url: location.href.slice(0, 2000), title: (ld && ld.title) || h1 || clean(document.title).slice(0, 200), company, text: clean(document.body ? document.body.innerText : "").slice(0, 20000) };
  }

  function send(message) {
    try {
      return chrome.runtime.sendMessage(message).catch(() => null);
    } catch {
      // La extensión se actualizó o se quitó: el panel ya no sirve.
      destroy();
      return Promise.resolve(null);
    }
  }

  /* ---------- Estado y dibujo ---------- */

  let host = null;
  let root = null;
  // `summoned`: la persona abrió el panel con el ícono de Maru (0.8.4); se queda aunque la página no sea un aviso.
  const state = { open: false, view: "aviso", info: null, preview: null, result: null, error: "", progress: "", busy: false, note: "", focusMsg: "", summoned: false };

  const ICON = (() => {
    try {
      return chrome.runtime.getURL("icons/128.png");
    } catch {
      return "";
    }
  })();

  const CSS_TEXT = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap { font: 14px/1.45 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #000; }
    .panel { position: fixed; top: 0; right: 0; bottom: 0; width: 400px; max-width: 100vw; background: #fff; border-left: 1px solid #e2e5e8;
      box-shadow: -12px 0 32px rgba(0,0,0,.08); display: flex; flex-direction: column; z-index: 2147483646; }
    .head { height: 64px; flex: none; display: flex; align-items: center; gap: 12px; padding: 0 20px; border-bottom: 1px solid #eef0f2; }
    .avatar { width: 36px; height: 36px; border-radius: 50%; box-shadow: 0 0 0 3px #00f0a0; background: #00f0a0; image-rendering: pixelated; }
    .brand { font-weight: 800; font-size: 24px; letter-spacing: -0.01em; }
    .min { all: unset; margin-left: auto; width: 36px; height: 36px; border-radius: 10px; background: #f2f4f5; font-size: 20px; cursor: pointer; display: grid; place-items: center; }
    .min:focus-visible, button:focus-visible, a:focus-visible { outline: 2px solid #136c39; outline-offset: 2px; }
    .body { flex: 1; min-height: 0; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; gap: 16px; }
    .foot { flex: none; margin: 0; padding: 12px 20px; border-top: 1px solid #eef0f2; font-size: 12px; color: #5c6066; text-align: center; }
    .job { display: flex; gap: 12px; align-items: center; }
    .tile { width: 44px; height: 44px; border-radius: 12px; background: #111; color: #fff; display: grid; place-items: center; font-weight: 700; flex: none; }
    .job-title { margin: 0; font-weight: 700; font-size: 16px; line-height: 1.25; }
    .job-sub { margin: 2px 0 0; font-size: 13px; color: #5c6066; }
    .label { margin: 0; font-size: 12px; font-weight: 600; color: #5c6066; text-transform: uppercase; letter-spacing: .05em; }
    ul { margin: 0; padding: 0; list-style: none; }
    .jobcard { border-radius: 16px; box-shadow: inset 0 0 0 1px #e2e5e8; padding: 14px; display: flex; gap: 12px; align-items: center; }
    .jobcard .job-title { font-size: 15px; }
    .match { flex: none; width: 58px; height: 58px; border-radius: 50%; display: grid; place-items: center; }
    .match span { width: 46px; height: 46px; border-radius: 50%; background: #fff; display: grid; place-items: center; font-size: 15px; font-weight: 700; }
    .cta .btn { border-radius: 14px 14px 0 0; font-size: 17px; padding: 16px; }
    .cta .btn:only-child { border-radius: 14px; }
    .quota { margin: 0; border-radius: 0 0 14px 14px; background: #effbe8; padding: 8px; font-size: 13px; color: #136c39; text-align: center; }
    .list { border-radius: 16px; box-shadow: inset 0 0 0 1px #e2e5e8; display: flex; flex-direction: column; }
    .row { all: unset; box-sizing: border-box; width: 100%; display: flex; align-items: center; gap: 12px; padding: 13px 14px; border-bottom: 1px solid #eef0f2; }
    .row:last-child { border-bottom: 0; }
    button.row { cursor: pointer; } button.row:hover { background: #f8f9fa; }
    .row.stack { flex-direction: column; align-items: stretch; gap: 9px; }
    .row-top { display: flex; align-items: center; gap: 12px; }
    .row svg { flex: none; }
    .row-text { flex: 1; min-width: 0; }
    .row-title { display: block; font-size: 14px; font-weight: 600; }
    .row-sub { display: block; font-size: 12px; color: #5c6066; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .row-sub.warn { color: #7a5100; } .row-sub.ok { color: #136c39; font-weight: 600; }
    .row-extra { padding-left: 32px; font-size: 12px; }
    .soft { all: unset; box-sizing: border-box; margin-left: 32px; border-radius: 10px; background: #f2f4f5; padding: 10px; font-size: 14px; font-weight: 600; text-align: center; cursor: pointer; }
    .soft:hover { background: #e7eaec; }
    .chev { flex: none; font-size: 16px; }
    .req { flex: none; border-top: 1px solid #e2e5e8; padding: 14px 20px 16px; display: flex; flex-direction: column; gap: 9px; }
    .req-line { display: flex; align-items: center; gap: 10px; font-size: 14px; }
    .req-sep { color: #c9ced3; }
    .req .link { margin-left: auto; }
    .bar { height: 8px; border-radius: 99px; background: #e4f7d4; overflow: hidden; }
    .bar span { display: block; height: 100%; background: #00d795; }
    .cv { border-radius: 16px; background: #effbe8; padding: 14px; display: flex; gap: 12px; align-items: center; }
    .pdf { width: 42px; height: 52px; border-radius: 6px; background: #fff; box-shadow: 0 1px 0 #d6e8cb; display: grid; place-items: center; font-size: 11px; font-weight: 700; color: #c2253a; flex: none; }
    .cv-text { min-width: 0; flex: 1; }
    .cv-label { margin: 0; font-size: 12px; font-weight: 600; color: #136c39; text-transform: uppercase; letter-spacing: .04em; }
    .cv-name { margin: 3px 0 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .cv-sub { margin: 2px 0 0; font-size: 12px; color: #5c6066; }
    .link { all: unset; cursor: pointer; font-size: 13px; font-weight: 600; color: #136c39; text-decoration: underline; text-underline-offset: 3px; flex: none; }
    .btn { all: unset; box-sizing: border-box; display: block; width: 100%; border-radius: 14px; padding: 15px 16px; font-size: 16px; font-weight: 700; text-align: center; cursor: pointer; }
    .btn[disabled] { opacity: .6; cursor: default; }
    .neon { background: #00f0a0; color: #000; } .neon:hover { background: #00d795; }
    .ghost { border: 1.5px solid #000; background: #fff; color: #000; padding: 12px 16px; font-size: 15px; font-weight: 600; } .ghost:hover { background: #f5f6f7; }
    .muted { margin: 0; font-size: 13px; color: #5c6066; line-height: 1.45; }
    .small-center { margin: -6px 0 0; font-size: 12px; color: #5c6066; text-align: center; }
    .group { border-radius: 14px; background: #f5f6f7; padding: 12px 14px; display: flex; flex-direction: column; gap: 6px; }
    .group.you { background: #fff7e0; }
    .group-head { margin: 0; display: flex; justify-content: space-between; font-size: 14px; font-weight: 700; }
    .group ul { list-style: disc; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; }
    .group li { font-size: 13px; color: #2b2f33; }
    .ring-row { display: flex; align-items: center; gap: 16px; }
    .ring { width: 92px; height: 92px; border-radius: 50%; display: grid; place-items: center; flex: none; }
    .ring span { width: 72px; height: 72px; border-radius: 50%; background: #fff; display: grid; place-items: center; font-weight: 700; font-size: 24px; }
    .ring-title { margin: 0; font-size: 18px; font-weight: 700; }
    .items { display: flex; flex-direction: column; gap: 8px; }
    .done { display: flex; gap: 10px; align-items: center; border-radius: 12px; padding: 10px 12px; background: #effbe8; font-size: 14px; font-weight: 600; }
    .done .d { width: 20px; height: 20px; border-radius: 50%; background: #00f0a0; display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; }
    .item { all: unset; box-sizing: border-box; width: 100%; cursor: pointer; display: flex; gap: 10px; align-items: flex-start; border-radius: 12px; padding: 10px 12px; }
    .item.warn { background: #fceeba; } .item.miss { background: #ffe5e0; }
    .item .d { width: 20px; height: 20px; border-radius: 50%; background: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 700; flex: none; }
    .item.warn .d, .item.warn .t { color: #7a5100; } .item.miss .d, .item.miss .t { color: #9b1c2e; }
    .item .txt { flex: 1; min-width: 0; }
    .item .t { display: block; font-size: 14px; font-weight: 600; }
    .item .s { display: block; font-size: 12px; color: #3d4146; margin-top: 2px; }
    .item .go { font-size: 13px; font-weight: 600; flex: none; }
    .alert { border-radius: 12px; background: #ffe5e0; color: #9b1c2e; padding: 12px 14px; font-size: 14px; }
    .note { border-radius: 12px; background: #effbe8; padding: 10px 12px; font-size: 13px; }
    .spin { width: 40px; height: 40px; border-radius: 50%; border: 4px solid #e4f7d4; border-top-color: #00d795; animation: r 0.9s linear infinite; margin: 8px auto; }
    @keyframes r { to { transform: rotate(360deg); } }
    .tab { all: unset; position: fixed; right: 0; top: 38vh; width: 64px; border-radius: 18px 0 0 18px; background: #000; color: #fff; padding: 14px 0 16px;
      display: flex; flex-direction: column; align-items: center; gap: 10px; cursor: pointer; box-shadow: -8px 8px 28px rgba(0,0,0,.22); z-index: 2147483646; }
    .tab .avatar { width: 40px; height: 40px; }
    .tab-name { font-weight: 700; font-size: 15px; }
    .tab-cta { font-size: 11px; font-weight: 700; background: #00f0a0; color: #000; border-radius: 999px; padding: 3px 7px; }
    @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
  `;

  function render() {
    if (!host) {
      host = document.createElement("div");
      host.setAttribute("data-maru-launcher", "");
      root = host.attachShadow({ mode: "open" });
      root.addEventListener("click", onClick);
    }
    if (!host.isConnected) document.documentElement.appendChild(host);
    const avatar = ICON ? `<img class="avatar" src="${esc(ICON)}" alt="">` : `<span class="avatar" aria-hidden="true"></span>`;
    const html = state.open
      ? `<aside class="panel" aria-label="Maru"><div class="head">${avatar}<span class="brand">Maru</span><button class="min" data-a="close" aria-label="Minimizar Maru">›</button></div>
         <div class="body">${view()}</div>${footer()}</aside>`
      : `<button class="tab" data-a="open" aria-label="Abrir Maru">${avatar}<span class="tab-name">Maru</span><span class="tab-cta">Aplicar</span></button>`;
    root.innerHTML = `<style>${CSS_TEXT}</style><div class="wrap">${html}</div>`;
  }

  function jobHeader(sub) {
    const info = state.info || {};
    const job = info.job || pageJob();
    const initial = esc(((job.company || job.title || "M").trim()[0] || "M").toUpperCase());
    return `<div class="job"><span class="tile" aria-hidden="true">${initial}</span><div style="min-width:0"><p class="job-title">${esc(job.title || "Este aviso")}</p>
      <p class="job-sub">${esc([job.company, sub].filter(Boolean).join(" · "))}</p></div></div>`;
  }

  function cvCard(label) {
    const cv = state.info && state.info.cv;
    if (!cv) return "";
    return `<div class="cv"><span class="pdf" aria-hidden="true">${esc(cv.ext || "PDF")}</span><div class="cv-text"><p class="cv-label">${esc(label)}</p>
      <p class="cv-name" title="${esc(cv.title)}">${esc(cv.title)}</p><p class="cv-sub">${esc(cv.sub)}</p></div>${cv.canView ? `<button class="link" data-a="view-cv">Ver</button>` : ""}</div>`;
  }

  const ICONS = {
    datos: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 9h18"/></svg>',
    cv: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><path d="M6 3h9l4 4v14H6z"/><path d="M9 12h7M9 16h7"/></svg>',
    carta: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>',
    portales: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg>',
    seguimiento: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/></svg>',
    gente: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.8" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18.5 14.8c1.6.8 2.7 2.5 3 5.2"/></svg>',
  };

  /** El aviso arriba, con el match si Maru lo midió (sólo para avisos que vinieron de una búsqueda en Maru). */
  function jobCard() {
    const info = state.info || {};
    const job = info.job || pageJob();
    const initial = esc(((job.company || job.title || "M").trim()[0] || "M").toUpperCase());
    const m = typeof info.match === "number" ? Math.max(0, Math.min(100, Math.round(info.match))) : null;
    const ring =
      m === null ? "" : `<div class="match" role="img" aria-label="Match con tu CV: ${m}%" title="Match con tu CV" style="background:conic-gradient(#00d795 0 ${m}%, #e4f7d4 ${m}% 100%)"><span>${m}%</span></div>`;
    return `<div class="jobcard"><span class="tile" aria-hidden="true">${initial}</span><div style="min-width:0;flex:1"><p class="job-title">${esc(job.title || "Este aviso")}</p>
      <p class="job-sub">${esc(job.company || "Maru reconoció este aviso")}</p></div>${ring}</div>`;
  }

  /** ¿El formulario pide carta de presentación? */
  function asksCoverLetter() {
    return [...document.querySelectorAll(FIELD)].some((el) => (!host || !host.contains(el)) && /cover letter|carta de presentaci|motivation letter|carta de motivaci/i.test(fieldText(el)));
  }

  /** Lo que hace falta para esta postulación: tus datos, el CV, la carta y quién decide. */
  /** «Tus datos para formularios», con qué falta y «Editar» (también en el resultado, desde la 0.8.2). */
  const datosButton = (datos) =>
    `<button class="row" data-a="datos">${ICONS.datos}<span class="row-text"><span class="row-title">Tus datos para formularios</span><span class="row-sub ${datos.ok ? "ok" : "warn"}">${esc(datos.text)}</span></span><span class="link" aria-hidden="true">Editar ›</span></button>`;
  const datosRow = () => `<div class="list">${datosButton((state.info || {}).datos || { ok: false, text: "Revisalos antes de completar" })}</div>`;

  /** Maru en los portales: el permiso se da desde el menú de Maru (Chrome sólo lo pide ahí, con un clic). */
  function portalesRow() {
    const p = (state.info || {}).portales;
    if (!p) return "";
    const all = p.activos >= p.total;
    return all
      ? `<div class="row">${ICONS.portales}<span class="row-text"><span class="row-title">Maru en los portales</span><span class="row-sub ok">✓ Activa en ${p.total} portales</span></span></div>`
      : `<button class="row" data-a="menu" data-motivo="activar">${ICONS.portales}<span class="row-text"><span class="row-title">Activá Maru en los portales</span><span class="row-sub warn">Aparece sola en cada aviso de Greenhouse, Lever, Ashby, Workday y más</span></span><span class="link" aria-hidden="true">Activar ›</span></button>`;
  }
  const seguimientoRow = () =>
    `<button class="row" data-a="tracker">${ICONS.seguimiento}<span class="row-text"><span class="row-title">Tu seguimiento</span><span class="row-sub">Postulaciones, entrevistas y contactos, en Maru</span></span><span class="chev" aria-hidden="true">›</span></button>`;
  const cambiarCv = `<button class="link" data-a="menu" data-motivo="cv">Cambiar</button>`;

  /** Inicio (0.8.4): con el ícono, en una página que no es un aviso. Todo lo de Maru en un lugar. */
  function homeView() {
    const info = state.info || {};
    const p = info.persona;
    const cv = info.cv;
    const atajo = info.atajo ? `<p class="small-center">Para completar un formulario: <b>${esc(info.atajo)}</b> o el botón de Maru en el formulario.</p>` : "";
    if (!info.profile) {
      return `<div class="jobcard"><div style="min-width:0;flex:1"><p class="job-title">Cargá tu CV una vez</p><p class="job-sub">Maru lo lee y después completa los formularios por vos.</p></div></div>
        <button class="btn neon" data-a="menu" data-motivo="cv">Cargar mi CV</button><div class="list">${portalesRow()}${seguimientoRow()}</div>`;
    }
    return `<div class="jobcard"><div style="min-width:0;flex:1"><p class="job-title">${esc(p && p.nombre ? `Hola, ${p.nombre.split(" ")[0]}` : "Tu Maru")}</p><p class="job-sub">${esc((p && p.titulo) || "Tu CV está listo para completar postulaciones")}</p></div></div>
      <div class="list">
        ${portalesRow()}
        ${cv ? `<div class="row">${ICONS.cv}<span class="row-text"><span class="row-title">CV</span><span class="row-sub" title="${esc(cv.title)}">${esc(cv.title)}</span></span>${cv.canView ? `<button class="link" data-a="view-cv">Ver</button>` : ""}${cambiarCv}</div>` : ""}
        ${datosButton(info.datos || { ok: false, text: "Revisalos antes de completar" })}
        ${seguimientoRow()}
      </div>
      <p class="note">Abrí un aviso o un formulario de postulación: Maru te muestra qué va a completar y busca a quien decide.</p>
      ${atajo}`;
  }

  function needsList() {
    const info = state.info || {};
    const datos = info.datos || { ok: false, text: "Revisalos antes de completar" };
    const cv = info.cv;
    const tailored = cv && cv.kind === "tailored";
    const cvRow = cv
      ? `<div class="row stack"><div class="row-top">${ICONS.cv}<span class="row-text"><span class="row-title">CV</span><span class="row-sub" title="${esc(cv.title)}">${esc(cv.title)}</span></span>${cv.canView ? `<button class="link" data-a="view-cv">Ver</button>` : ""}${cambiarCv}</div>
        ${tailored ? `<span class="row-extra row-sub ok">✓ ${esc(cv.sub.replace(/^Armado en Maru/, "Armado para este aviso"))}</span>` : cv.tailorUrl ? `<a class="link row-extra" href="${esc(cv.tailorUrl)}" target="_blank" rel="noopener" style="align-self:flex-start">Adaptar a este aviso ↗</a>` : ""}</div>`
      : "";
    return `<div class="list">
      ${datosButton(datos)}
      ${cvRow}
      <div class="row stack"><div class="row-top">${ICONS.carta}<span class="row-text"><span class="row-title">Carta de presentación</span><span class="row-sub">${asksCoverLetter() ? "Este formulario la pide" : "Para este aviso, con tu CV"}</span></span></div>
        <button class="soft" data-a="carta">Escribir la carta con Maru</button></div>
      <button class="row" data-a="contacts">${ICONS.gente}<span class="row-text"><span class="row-title">Quién decide</span><span class="row-sub">Buscar en LinkedIn a quien lidera y a quien recluta</span></span><span class="chev" aria-hidden="true">›</span></button>
      ${seguimientoRow()}
      ${(info.portales && info.portales.activos < info.portales.total) ? portalesRow() : ""}
    </div>`;
  }

  /** Campos obligatorios del formulario que se ve en la página: cuántos hay y cuántos tienen algo. */
  function requiredStatus() {
    const groups = new Map();
    for (const el of document.querySelectorAll(FIELD)) {
      if (host && host.contains(el)) continue;
      if (el.type !== "file" && !isShown(el)) continue;
      const star = /\*\s*$/.test(clean(((el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest("label") || {}).textContent || ""));
      if (!(el.required || el.getAttribute("aria-required") === "true" || star)) continue;
      const key = (el.type === "radio" || el.type === "checkbox") && el.name ? `g:${el.name}` : el;
      const filled = el.type === "radio" || el.type === "checkbox" ? el.checked : el.type === "file" ? !!(el.files && el.files.length) : !!clean(el.value);
      const prev = groups.get(key);
      groups.set(key, { el: (prev && prev.el) || el, filled: !!(prev && prev.filled) || filled });
    }
    const list = [...groups.values()];
    return { total: list.length, filled: list.filter((g) => g.filled).length, firstEmpty: (list.find((g) => !g.filled) || {}).el || null };
  }

  let req = { total: 0, filled: 0, firstEmpty: null };
  function footer() {
    if (req.total && state.view !== "trabajando") {
      const pct = Math.round((req.filled / req.total) * 100);
      return `<div class="req"><div class="req-line"><span><b>${req.filled} de ${req.total}</b> obligatorios completos</span><span class="req-sep" aria-hidden="true">|</span><b>${pct}%</b>
        ${req.filled < req.total ? `<button class="link" data-a="missing">Qué falta</button>` : ""}</div><div class="bar" role="progressbar" aria-label="Obligatorios completos" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><span style="width:${pct}%"></span></div></div>`;
    }
    return `<p class="foot">Maru nunca envía nada por vos: revisás y enviás.</p>`;
  }

  /** Recalcula los obligatorios; redibuja sólo si cambió algo. */
  function refreshRequired() {
    const next = applicationForm() ? requiredStatus() : { total: 0, filled: 0, firstEmpty: null };
    const changed = next.total !== req.total || next.filled !== req.filled;
    req = next;
    if (changed && state.open && host) render();
  }

  function view() {
    const info = state.info;
    if (!info) return `<div class="spin" role="status" aria-label="Cargando"></div>`;
    if (state.view === "trabajando") {
      return `${jobHeader("completando el formulario")}<div class="spin" aria-hidden="true"></div><p class="muted" role="status" style="text-align:center">${esc(state.progress || "Maru está completando el formulario…")}</p>`;
    }
    if (state.view === "error") {
      return `${jobHeader("")}<div class="alert" role="alert">${esc(state.error)}</div><button class="btn ghost" data-a="back">Volver</button>`;
    }
    if (state.view === "inicio") return homeView();
    if (!info.profile) {
      return `${jobHeader("Maru reconoció este aviso")}<div class="note">Para completar postulaciones, cargá tu CV una vez.</div>
        <button class="btn neon" data-a="menu" data-motivo="cv">Cargar mi CV</button>
        <button class="btn ghost" data-a="contacts">Buscar a quien decide en LinkedIn</button>`;
    }
    if (state.view === "preview" && state.preview) {
      const p = state.preview;
      const groups = p.groups
        .map((g) => `<div class="group${g.you ? " you" : ""}"><p class="group-head"><span>${esc(g.title)}</span><span>${g.count}</span></p><ul>${g.items.map((i) => `<li>${esc(i)}</li>`).join("")}</ul></div>`)
        .join("");
      const n = p.total;
      return `${jobHeader(p.ats ? `formulario de ${p.ats}` : "formulario")}${cvCard("Se adjunta este CV")}<p class="label">Lo que va a completar</p>${groups}
        ${n ? `<button class="btn neon" data-a="fill">Completar ${n} ${n === 1 ? "campo" : "campos"}</button>` : `<p class="muted">No hay campos vacíos para completar en este formulario.</p>`}`;
    }
    if (state.view === "resultado" && state.result) {
      const r = state.result;
      const total = r.completados + r.pendientes;
      const pct = total ? Math.round((r.completados / total) * 100) : 0;
      const title = pct >= 100 ? (r.revisar ? "Lista para revisar" : "Lista para enviar") : pct >= 70 ? "Casi lista" : "Faltan algunos datos";
      const left = (r.items || []).length;
      const sub = `${r.completados} de ${total} campos completos. ${left ? (left === 1 ? "Revisá el de abajo y enviala." : `Revisá los ${left === 2 ? "dos" : left} de abajo y enviala.`) : "Revisala y enviala."}`;
      const items = (r.items || [])
        .slice(0, 12)
        .map(
          (i) => `<li><button class="item ${i.kind === "falta" ? "miss" : "warn"}" data-a="focus" data-id="${esc(i.id)}" data-label="${esc(i.label)}"><span class="d" aria-hidden="true">!</span>
            <span class="txt"><span class="t">${esc(i.label)}${i.kind === "falta" ? " (obligatoria)" : ""}</span><span class="s">${esc(i.kind === "falta" ? "No está en tus datos. Completala vos." : i.nota || "Maru lo redactó o lo dedujo: revisalo.")}</span></span>
            <span class="go" aria-hidden="true">Ir ↓</span></button></li>`,
        )
        .join("");
      const done = r.completados - r.revisar;
      return `${jobHeader("formulario completado")}
        <div class="ring-row"><div class="ring" role="img" aria-label="${pct}% completo" style="background:conic-gradient(#00d795 0 ${pct}%, #f2f4f5 ${pct}% 100%)"><span>${pct}%</span></div>
        <div><p class="ring-title">${esc(title)}</p><p class="muted" style="margin-top:3px">${esc(sub)}</p></div></div>
        <ul class="items">${done ? `<li class="done"><span class="d" aria-hidden="true">✓</span><span>${done} ${done === 1 ? "completo" : "completos"}${r.tailored ? ", con tu CV a medida adjunto" : ""}</span></li>` : ""}${items}</ul>
        ${state.focusMsg ? `<p class="note" role="status">${esc(state.focusMsg)}</p>` : ""}
        ${datosRow()}
        ${state.note ? `<p class="note" role="status">${esc(state.note)}</p>` : `<button class="btn neon" data-a="applied">Ya la envié</button><p class="small-center">Pasa a Postuladas en tu seguimiento, con la fecha.</p>`}
        <button class="btn ghost" data-a="contacts">Buscar a quien decide en LinkedIn</button>`;
    }
    // Aviso o formulario: el aviso, la acción que toca y lo que hace falta para esta postulación.
    const form = applicationForm();
    const quota = typeof info.quota === "number" ? info.quota : null;
    const quotaText = quota === null ? "" : quota === 0 ? "Usaste los completados gratis de hoy" : quota === 1 ? "Te queda 1 uso hoy" : `Te quedan ${quota} usos hoy`;
    return `${jobCard()}
      <div class="cta"><button class="btn neon" data-a="go"${state.busy ? " disabled" : ""}>${form ? "Completar formulario" : "Ir al formulario y completar"}</button>${quotaText ? `<p class="quota">${esc(quotaText)}</p>` : ""}</div>
      ${state.note ? `<p class="note" role="status">${esc(state.note)}</p>` : ""}
      ${needsList()}`;
  }

  /* ---------- Acciones ---------- */

  async function loadInfo() {
    const info = await send({ type: "panel-state", page: pageJob() });
    if (info && !info.error) state.info = info;
    else state.info = state.info || { profile: false, steps: [] };
    if (state.open) render();
  }

  async function preview() {
    session.set(pendingKey(), null);
    state.view = "trabajando";
    state.progress = "Leyendo el formulario…";
    state.open = true;
    render();
    const p = await send({ type: "preview-tab" });
    if (!p || p.error) return fail((p && p.error) || "No pudimos leer el formulario. Recargá la página y probá de nuevo.");
    state.preview = p;
    state.view = "preview";
    render();
  }

  async function fill() {
    state.view = "trabajando";
    state.progress = `Maru está completando ${state.preview ? state.preview.total : ""} campos…`.replace("  ", " ");
    render();
    const r = await send({ type: "fill-tab", panel: true });
    if (!r || r.error) return fail((r && r.error) || "Algo salió mal. Recargá la página y probá de nuevo.");
    showResult(r);
  }

  function showResult(r) {
    state.result = r;
    state.note = "";
    state.view = "resultado";
    state.open = true;
    render();
  }

  function fail(message) {
    state.error = message;
    state.view = "error";
    render();
  }

  /** Del aviso al formulario: si ya está en la página, la vista previa; si no, el link o botón de «Postularme». */
  function goToForm() {
    if (applicationForm()) return preview();
    session.set(pendingKey(), "1");
    const path = location.pathname.replace(/\/+$/, "");
    if (/(^|\.)ashbyhq\.com$/.test(location.hostname) && !/\/application$/.test(path)) {
      const tab = applyControl();
      if (tab) tab.click();
      else location.assign(`${path}/application`);
    } else if (/(^|\.)lever\.co$/.test(location.hostname) && !/\/apply$/.test(path)) {
      location.assign(`${path}/apply`);
    } else {
      const control = applyControl();
      if (control) control.click();
      else {
        session.set(pendingKey(), null);
        state.note = "No encontramos el botón para postularte. Abrí el formulario del aviso y Maru te muestra qué va a completar.";
        render();
        return;
      }
    }
    state.note = "Abriendo el formulario…";
    render();
    // Si el formulario se dibuja en esta misma página, lo detecta el observador y abre la vista previa.
  }

  async function onClick(e) {
    const el = e.target.closest("[data-a]");
    if (!el) return;
    const a = el.getAttribute("data-a");
    if (a === "open") {
      state.open = true;
      session.set(closedKey(), null);
      render();
      if (!state.info) loadInfo();
    } else if (a === "close") {
      state.open = false;
      session.set(closedKey(), "1");
      // Abierto con el ícono en una página que no es un aviso: se cierra del todo (el ícono lo vuelve a abrir).
      if (state.view === "inicio" && host) {
        state.summoned = false;
        host.remove();
        return;
      }
      render();
    } else if (a === "go") goToForm();
    else if (a === "fill") fill();
    else if (a === "back") {
      state.view = state.result ? "resultado" : "aviso";
      render();
    } else if (a === "focus") {
      const label = el.getAttribute("data-label") || "";
      state.focusMsg = "";
      const r = await send({ type: "focus-field", id: el.getAttribute("data-id"), label });
      if (!r || !r.ok) {
        state.focusMsg = `No pudimos llevarte a «${label}»: el portal volvió a dibujar el formulario. Buscalo a mano.`;
        render();
      }
    }
    else if (a === "view-cv") send({ type: "view-cv" });
    else if (a === "menu") send({ type: "open-menu", motivo: el.getAttribute("data-motivo") || "" });
    else if (a === "tracker") send({ type: "open-maru", path: "/seguimiento" });
    else if (a === "carta") send({ type: "open-maru", path: "/carta" });
    else if (a === "datos") send({ type: "open-datos", section: state.info && state.info.datos && /países/.test(state.info.datos.text) ? "trabajo" : "preferencias" });
    else if (a === "missing") {
      const target = req.firstEmpty;
      if (target) {
        if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.focus({ preventScroll: true });
      }
    }
    else if (a === "contacts") {
      el.disabled = true;
      const r = await send({ type: "contacts-tab" });
      el.disabled = false;
      if (r && r.error) fail(r.error);
    } else if (a === "applied") {
      el.disabled = true;
      const r = await send({ type: "applied-tab", page: pageJob() });
      state.note = r && r.ok ? (r.opened ? "Abrimos tu seguimiento en Maru para guardarla." : "Guardada en tu seguimiento como Postulada.") : "No pudimos guardarla. Probá de nuevo.";
      render();
      loadInfo();
    }
  }

  // La extensión avisa el progreso y el resultado cuando se completa desde el ícono o con Alt+Shift+M.
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg || msg.type !== "maru-panel" || !host) return;
      if (msg.progress) {
        state.view = "trabajando";
        state.progress = msg.progress;
        state.open = true;
        render();
      }
      if (msg.result) {
        if (msg.result.error) fail(msg.result.error);
        else showResult(msg.result);
      }
    });
  } catch {
    // sin chrome.runtime (tests): sólo el panel
  }

  /* ---------- Cuándo aparece ---------- */

  let shownFor = "";
  /** Muestra el panel si la página es un aviso o un formulario; abierto la primera vez, después como la persona lo dejó. */
  function check() {
    const form = applicationForm();
    if (!form && !jobPage()) {
      if (state.summoned) {
        // Abierto con el ícono: el inicio, aunque la página no sea un aviso.
        if (shownFor !== "inicio") {
          shownFor = "inicio";
          state.view = "inicio";
          state.info = null;
          render();
          loadInfo();
        } else if (!host || !host.isConnected) render();
        return true;
      }
      if (host) host.remove();
      shownFor = "";
      return false;
    }
    const key = jobPath();
    if (shownFor !== key) {
      state.summoned = false;
      shownFor = key;
      state.info = null;
      state.preview = null;
      state.result = null;
      state.note = "";
      state.view = "aviso";
      // Abierto salvo que la persona lo haya cerrado en este aviso, o en pantallas angostas (ahí, la pestaña).
      state.open = session.get(closedKey()) !== "1" && window.innerWidth >= 900;
      render();
      loadInfo();
    } else if (!host || !host.isConnected) render();
    if (form && session.get(pendingKey()) === "1" && state.view !== "trabajando") preview();
    refreshRequired();
    return true;
  }

  // Los portales arman el formulario después de cargar (Ashby, Lever) o cambian de pestaña sin recargar.
  // Se mira mientras la página esté abierta, sin límite de tiempo, con una pausa para no recorrerla en cada cambio.
  let timer = 0;
  let lastUrl = location.href;
  const obs = new MutationObserver((records) => {
    if (host && records.every((r) => host.contains(r.target) || r.target === host)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (location.href !== lastUrl) lastUrl = location.href;
      check();
    }, 400);
  });
  let inputTimer = 0;
  const onInput = (e) => {
    if (host && e.composedPath && e.composedPath().includes(host)) return;
    clearTimeout(inputTimer);
    inputTimer = setTimeout(refreshRequired, 250);
  };
  document.addEventListener("input", onInput, true);
  document.addEventListener("change", onInput, true);
  // Al volver de «Tus datos para formularios», el panel muestra lo que quedó.
  const onVisible = () => {
    if (document.visibilityState === "visible" && host && host.isConnected) loadInfo();
  };
  document.addEventListener("visibilitychange", onVisible);
  check();
  obs.observe(document.documentElement, { childList: true, subtree: true });

  function destroy() {
    obs.disconnect();
    clearTimeout(timer);
    clearTimeout(inputTimer);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("change", onInput, true);
    document.removeEventListener("visibilitychange", onVisible);
    if (host) host.remove();
  }

  /** El ícono de Maru (0.8.4): abre el panel o, si ya está abierto, lo minimiza. */
  function summon() {
    if (host && host.isConnected && state.open) {
      state.open = false;
      if (state.view === "inicio") {
        state.summoned = false;
        host.remove();
      } else render();
      return false;
    }
    session.set(closedKey(), null);
    if (!check()) {
      state.summoned = true;
      check();
    }
    state.open = true;
    render();
    if (!state.info) loadInfo();
    return true;
  }

  window.__maruLauncher = {
    version: VERSION,
    summon,
    applicationForm,
    jobPage,
    requiredStatus,
    check,
    destroy,
    get panel() {
      return !!host && host.isConnected;
    },
  };
})();
