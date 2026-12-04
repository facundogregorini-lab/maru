// Popup: activar Maru en los portales, cargar el CV una vez (Maru lo lee con /api/profile), tus datos para formularios
// y botón para completar.

const DEFAULT_SERVER = "https://www.marucoach.com";
const MAX_FILE_BYTES = 3 * 1024 * 1024; // igual que la web: Vercel acepta hasta 4,5 MB por request
const MIN_TEXT_CHARS = 80;

const $ = (id) => document.getElementById(id);
// Desde la 0.8.4 el ícono abre el panel de la derecha, y el panel abre este menú para lo que Chrome sólo deja hacer
// desde acá con un clic: `motivo` es activar (los portales), cv (cargar otro) o contactos (permiso para LinkedIn).
// Si Chrome no pudo abrirlo como menú, se abre como página (`pagina`) con la pestaña del aviso en `tab`.
const params = new URLSearchParams(location.search);
const motivo = params.get("motivo") || "";
const targetTab = Number(params.get("tab")) || null;
let pickedFile = null;

function status(message, error = false) {
  $("status").textContent = message;
  $("status").classList.toggle("error", error);
}

async function server() {
  const { server } = await chrome.storage.local.get("server");
  return (server || DEFAULT_SERVER).replace(/\/+$/, "");
}

/** Compara versiones "x.y.z": negativo si a < b. */
function compareVersions(a, b) {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

/** Avisa si hay una versión nueva. Si no hay conexión, no muestra nada. */
async function checkUpdate() {
  const current = chrome.runtime.getManifest().version;
  try {
    const res = await fetch(`${await server()}/api/extension/version`);
    if (!res.ok) return;
    const { latest, minimum, downloadUrl } = await res.json();
    if (!latest || compareVersions(current, latest) >= 0) return;
    const blocked = minimum && compareVersions(current, minimum) < 0;
    $("update-title").textContent = blocked ? `Actualizá Maru (${latest}) para seguir completando.` : `Versión nueva (${latest}).`;
    if (fromStore) {
      // Desde la Store, Chrome la actualiza sola: no hay zip que bajar.
      $("update-text").textContent = "Chrome la instala sola en unas horas.";
      $("update-link").hidden = true;
    } else {
      $("update-text").textContent = "Bajala, descomprimila y reemplazá la carpeta en chrome://extensions: tu CV queda guardado.";
      $("update-link").href = downloadUrl;
    }
    $("update").hidden = false;
  } catch {
    // Sin conexión: se vuelve a revisar la próxima vez que se abra.
  }
}

/** Instalada desde la Chrome Web Store: se actualiza sola y no muestra opciones de desarrollo. */
const fromStore = !!chrome.runtime.getManifest().update_url;

/** Cuántos autocompletados gratis quedan hoy (lo informa Maru en cada uso). */
function renderQuota(quota) {
  const today = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
  const el = $("quota");
  if (!quota || quota.day !== today || typeof quota.remaining !== "number") {
    el.hidden = true;
    return;
  }
  el.textContent =
    quota.remaining === 0 ? "Usaste los autocompletados gratis de hoy. Se renuevan a las 0 h." : quota.remaining === 1 ? "Te queda 1 uso hoy." : `Te quedan ${quota.remaining} usos hoy.`;
  el.hidden = false;
}

async function render() {
  const stored = await chrome.storage.local.get(["profile", "siteProfile", "cv", "extras", "datos", "server", "quota"]);
  const { cv, server, quota } = stored;
  // Sin CV propio de la extensión, el que ya leyó Maru en el sitio (Postulación personalizada, Match…).
  const fromSite = !stored.profile && !!stored.siteProfile;
  const profile = stored.profile || stored.siteProfile;
  $("advanced").hidden = fromStore;
  renderQuota(quota);
  $("server").value = server || "";
  // «Cambiar CV» desde el panel: se carga otro sin borrar el que hay hasta que Maru lea el nuevo.
  const cambiar = motivo === "cv" && !!profile && !keepCv;
  $("setup").hidden = !!profile && !cambiar;
  $("ready").hidden = !profile || cambiar;
  $("cancel-cv").hidden = !cambiar;
  if (!profile || cambiar) return;
  $("name").textContent = profile.nombre || "Tu perfil";
  $("headline").textContent = profile.titulo || "";
  // El CV que se adjunta en esta pestaña: el a medida si Maru lo armó para este aviso, si no el que cargaste.
  const fallback = fromSite
    ? { title: "Tu CV de Maru", sub: "Si armás el CV a medida para el aviso en Maru, se adjunta ese", ext: "CV" }
    : cv
      ? { title: `Tu CV · ${cv.name}`, sub: "El que cargaste en Maru", ext: (cv.name.match(/\.(\w{2,4})$/) || [, "pdf"])[1].toUpperCase() }
      : { title: "Sin archivo para adjuntar", sub: "Cargaste tu experiencia como texto", ext: "CV" };
  showCv(fallback);
  renderDatos(stored);
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  if (tab && tab.id && /^https?:/.test(tab.url || "")) {
    const forTab = await chrome.runtime.sendMessage({ type: "cv-for-tab", tabId: tab.id }).catch(() => null);
    if (forTab && forTab.kind === "tailored") showCv({ title: forTab.title, sub: `Para este aviso · ${forTab.sub.replace(/^Armado/, "armado")}`, ext: "PDF" });
  }
}

function showCv({ title, sub, ext }) {
  $("cv-file").textContent = title;
  $("cv-file").title = title;
  $("cv-sub").textContent = sub;
  $("cv-ext").textContent = ext;
}

/* ---------- Tus datos para formularios ---------- */

// Se editan en datos.html (países y permisos, preferencias, igualdad de oportunidades). Acá, sólo qué falta.
function renderDatos(stored) {
  const D = self.MARU_DATOS;
  const datos = stored.datos ? D.normalizeDatos(stored.datos) : D.fromExtras(stored.extras || "");
  const st = D.status(datos);
  $("datos-status").textContent = st.text;
  $("datos-status").className = `small ${st.ok ? "ok" : "warn"}`;
}

$("datos").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("datos.html") });
  window.close();
});

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function canRead() {
  $("read").disabled = !pickedFile && $("cv-text").value.trim().length < MIN_TEXT_CHARS;
}

$("file").addEventListener("change", () => {
  const file = $("file").files[0];
  pickedFile = null;
  status("");
  if (file && file.size > MAX_FILE_BYTES) status("El archivo pesa más de 3 MB. Probá exportarlo de nuevo o pegá tu experiencia.", true);
  else if (file) pickedFile = file;
  $("file-name").textContent = pickedFile ? pickedFile.name : "Elegí tu CV o el PDF de tu LinkedIn (PDF o Word)";
  canRead();
});
$("cv-text").addEventListener("input", canRead);

$("read").addEventListener("click", async () => {
  $("read").disabled = true;
  status("Maru está leyendo tu CV. Tarda unos 20 segundos…");
  try {
    let cv = null;
    let source;
    if (pickedFile) {
      const base64 = await toBase64(pickedFile);
      const mime = pickedFile.type || (pickedFile.name.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "application/pdf");
      cv = { name: pickedFile.name, mime, base64 };
      source = { kind: "cv", fileBase64: base64, mimeType: mime };
    } else {
      source = { kind: "texto", text: $("cv-text").value.trim() };
    }
    const res = await fetch(`${await server()}/api/profile`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "No pudimos leer tu CV. Probá de nuevo.");
    await chrome.storage.local.set({ profile: data.profile, cv });
    keepCv = true;
    status("¡Listo! Abrí un formulario de postulación y tocá “Completar esta postulación”.");
    await render();
  } catch (err) {
    const offline = err instanceof TypeError;
    status(offline ? `No pudimos conectar con Maru (${await server()}).` : err.message, true);
    canRead();
  }
});

/** «Seguir con el CV que ya tenía»: vuelve al menú sin cambiar nada. */
let keepCv = false;
$("cancel-cv").addEventListener("click", () => {
  keepCv = true;
  status("");
  render();
});

$("change").addEventListener("click", async () => {
  await chrome.storage.local.remove(["profile", "cv", "siteProfile", "siteProfileAt"]);
  pickedFile = null;
  $("file").value = "";
  $("file-name").textContent = "Elegí tu CV o el PDF de tu LinkedIn (PDF o Word)";
  status("");
  await render();
  canRead();
});

$("server").addEventListener("change", async () => {
  const value = $("server").value.trim();
  if (value) await chrome.storage.local.set({ server: value });
  else await chrome.storage.local.remove("server");
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === "progress") status(msg.step);
});

/** La última página completada, para "Guardar en mi seguimiento". */
let lastPage = null;

/** Dominios de ATS embebidos en esta pestaña que todavía no tienen permiso (se piden al tocar Completar). */
let needAts = [];

/** Al abrir el popup (el clic en el ícono da acceso a esta pestaña), se mira si el formulario viene de un ATS embebido. */
async function checkAts() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !/^https?:/.test(tab.url || "")) return;
  needAts = (await chrome.runtime.sendMessage({ type: "ats-permissions", tabId: tab.id }).catch(() => [])) || [];
  $("ats-note").textContent = needAts.length ? `El formulario está dentro de ${needAts.join(", ")}. Al completar, Chrome te va a pedir permiso para ese sitio.` : "";
  $("ats-note").hidden = !needAts.length;
}

$("fill").addEventListener("click", async () => {
  // El permiso tiene que pedirse con el clic, antes de cualquier otra espera.
  if (needAts.length) {
    const granted = await chrome.permissions.request({ origins: needAts.map((d) => `https://*.${d}/*`) }).catch(() => false);
    // Sin permiso, Maru completa lo que está fuera de ese formulario y el resumen lo avisa.
    if (granted) {
      needAts = [];
      $("ats-note").hidden = true;
    }
  }
  $("fill").disabled = true;
  status("Empezando…");
  const result = await chrome.runtime.sendMessage({ type: "fill" });
  $("fill").disabled = false;
  if (!result) return status("Algo salió mal. Probá de nuevo.", true);
  status(result.error || result.summary, !!result.error);
  const { quota } = await chrome.storage.local.get("quota");
  renderQuota(quota);
  if (!result.error) {
    lastPage = result.page || null;
    dashboard(result);
  }
});

/**
 * Contactos de la vacante: el permiso para LinkedIn se pide con el clic (antes de cualquier otra espera) y Maru abre
 * su página de contactos, que busca en tu LinkedIn y te prepara cada invitación.
 */
$("contacts").addEventListener("click", async () => {
  const granted = await chrome.permissions.request({ origins: ["https://www.linkedin.com/*"] }).catch(() => false);
  if (!granted) return status("Para buscar contactos, Maru necesita permiso para LinkedIn. Lo usa sólo cuando tocás este botón.", true);
  $("contacts").disabled = true;
  status("Leyendo la vacante…");
  const result = await chrome.runtime.sendMessage({ type: "contacts", ...(targetTab ? { tabId: targetTab } : {}) }).catch(() => null);
  $("contacts").disabled = false;
  if (!result || result.error) status((result && result.error) || "Algo salió mal. Probá de nuevo.", true);
});

/** Guarda esta postulación en el seguimiento de la cuenta; sin sesión de Maru, abre el seguimiento con la postulación agregada. */
$("track").addEventListener("click", async () => {
  if (!lastPage) return;
  const result = await chrome.runtime.sendMessage({ type: "track", page: lastPage });
  if (result && result.ok && !result.opened) status("Guardada en tu seguimiento como Postulada.");
});

/** Completitud: los campos que Maru completó (los "para revisar" incluidos) sobre esos más los obligatorios vacíos. */
function dashboard({ completados = 0, revisar = 0, pendientes = 0 }) {
  const total = completados + pendientes;
  if (!total) return;
  const pct = Math.round((completados / total) * 100);
  $("pct").textContent = `${pct}%`;
  $("bar").style.width = `${pct}%`;
  $("n-ok").textContent = completados - revisar;
  $("n-warn").textContent = revisar;
  $("n-todo").textContent = pendientes;
  $("dashboard").hidden = false;
}

/* ---------- Maru en los portales (0.6.0) ---------- */

/**
 * Con permiso para los portales de empleo, Maru muestra «Completar con Maru» en cada formulario de esos sitios, sin
 * abrir el popup. El permiso se pide con este clic; los portales que ya se habían autorizado al completar cuentan.
 */
async function renderPortals() {
  const { origins } = await chrome.permissions.getAll();
  const granted = self.MARU_ATS.launcherMatches(origins).length;
  const total = self.MARU_ATS.ATS_DOMAINS.length;
  const all = granted === total;
  // Mientras falte algún portal, la tarjeta para activarlos va primero; con todos, una línea que lo confirma.
  $("activate").hidden = all;
  $("portals-text").textContent = `Activa en ${granted === 1 ? "1 portal" : `${granted} portales`}`;
  $("portals").hidden = !all;
}

$("portals-on").addEventListener("click", async () => {
  const granted = await chrome.permissions.request({ origins: self.MARU_ATS.atsPatterns() }).catch(() => false);
  if (granted) status("Listo: Maru aparece en cada aviso de los portales de empleo. Si tenías uno abierto, recargá la página.");
  renderPortals();
});

$("portals-off").addEventListener("click", async () => {
  await chrome.permissions.remove({ origins: self.MARU_ATS.atsPatterns() }).catch(() => false);
  status("Maru ya no aparece sola en los portales. Podés seguir completando desde este menú.");
  renderPortals();
});

/** Lo que vino a hacer desde el panel, primero y a la vista. */
function showMotivo() {
  if (motivo === "activar") {
    status("Tocá «Activar en todos los portales»: Chrome te pide permiso una sola vez.");
  } else if (motivo === "contactos") {
    $("contacts").classList.add("neon");
    $("contacts").classList.remove("ghost");
    status("Tocá «Contactos de esta vacante en LinkedIn»: Chrome te pide permiso para LinkedIn una sola vez.");
    $("contacts").focus();
  } else if (motivo === "cv") {
    status("Elegí el CV nuevo. El que tenías queda hasta que Maru lea este.");
  }
}

render().then(showMotivo);
checkUpdate();
checkAts();
renderPortals();
