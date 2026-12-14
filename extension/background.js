// Coordina el autocompletado: lee los campos de los frames de la pestaña,
// le pide a Maru qué poner en cada uno y los completa. Nunca envía el formulario.
// Permisos: sólo la pestaña donde la persona abre Maru (activeTab, con el clic en el ícono o Alt+Shift+M)
// y, si el formulario está embebido desde un ATS, ese dominio, con permiso pedido en el momento.
// Desde la 0.6.0, en los portales con permiso se carga solo launcher.js, el botón «Completar con Maru».

importScripts("jobkey.js", "ats.js", "datos-lib.js", "contactos-export.js", "contactos-busqueda.js");

const DEFAULT_SERVER = "https://www.marucoach.com";
/** Sitios de Maru: sólo desde ahí el puente (bridge.js) puede pasar postulaciones a la extensión. */
const MARU_ORIGINS = /^(https:\/\/(www\.)?marucoach\.com|http:\/\/localhost(:\d+)?)$/;

/** Error para mostrarle a la persona, con botones opcionales para el aviso (por ejemplo, "Ver planes"). */
class UserError extends Error {
  constructor(message, actions) {
    super(message);
    this.actions = actions || [];
  }
}

/** Instalada desde la Chrome Web Store (Chrome la actualiza sola) o cargada a mano desde el zip. */
const fromStore = () => !!chrome.runtime.getManifest().update_url;

/** Identificador al azar de esta instalación: sólo sirve para contar los usos gratis del día. */
async function installId() {
  const { installId: saved } = await chrome.storage.local.get("installId");
  if (saved) return saved;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ installId: id });
  return id;
}

async function settings() {
  const data = await chrome.storage.local.get(["profile", "siteProfile", "cv", "extras", "datos", "server", "postulaciones"]);
  // Sin un CV cargado en la extensión, se usa el que ya leyó Maru en el sitio (lo pasa bridge.js).
  return { ...data, profile: data.profile || data.siteProfile || null, server: (data.server || DEFAULT_SERVER).replace(/\/+$/, "") };
}

/** Corre `func` en los frames de la pestaña (en el mundo aislado de la extensión, donde vive window.__maru). */
async function run(tabId, func, args = [], frameIds) {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  let results;
  try {
    results = await chrome.scripting.executeScript({ target, func, args });
  } catch (err) {
    // Con activeTab, un iframe de otro dominio sin permiso no admite scripts: se sigue con la página principal.
    if (frameIds) throw err;
    results = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args });
  }
  return results.filter((r) => r && r.result !== undefined && r.result !== null);
}

/** Inyecta content.js donde hay acceso: la pestaña (activeTab) y los iframes de ATS ya autorizados. */
async function inject(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
  } catch {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: ["content.js"] });
  }
}

/**
 * Dominios de ATS embebidos en la página (iframes) para los que todavía no hay permiso.
 * Se leen desde la página principal, a la que sí hay acceso.
 */
async function missingAtsPermissions(tabId) {
  const [frame] = await run(tabId, () => [...document.querySelectorAll("iframe[src]")].map((f) => f.src).slice(0, 50), [], [0]).catch(() => []);
  const domains = new Set();
  for (const src of (frame && frame.result) || []) {
    try {
      const d = self.MARU_ATS.atsDomain(new URL(src).hostname);
      if (d) domains.add(d);
    } catch {
      // src inválido: se ignora
    }
  }
  const missing = [];
  for (const d of domains) if (!(await chrome.permissions.contains({ origins: [self.MARU_ATS.atsPattern(d)] }))) missing.push(d);
  return missing;
}

const toast = (tabId, message, opts) =>
  run(tabId, (m, o) => window.__maru && window.__maru.toast(m, o), [message, opts || {}], [0]).catch(() => {});

function progress(step) {
  chrome.runtime.sendMessage({ type: "progress", step }).catch(() => {});
}

/* ---------- Ícono: progreso real y error visible (que el botón nunca parezca no hacer nada) ---------- */

const badge = {
  working: (tabId) => {
    chrome.action.setBadgeBackgroundColor({ color: "#1c8c4c", tabId });
    chrome.action.setBadgeText({ text: "…", tabId });
  },
  done: (tabId, n) => {
    chrome.action.setBadgeBackgroundColor({ color: "#1c8c4c", tabId });
    chrome.action.setBadgeText({ text: n > 99 ? "99+" : String(n), tabId });
  },
  error: (tabId) => {
    chrome.action.setBadgeBackgroundColor({ color: "#c0623a", tabId });
    chrome.action.setBadgeText({ text: "!", tabId });
  },
};

/** Campos que sólo tiene un formulario de postulación (un widget de newsletter o de chat no los pide). */
const APPLY_WORDS = /cv|curr[ií]cul|resum[eé]|portfolio|portafolio|linkedin|github|postula|apply|application|experiencia|experience|cover letter|carta|pretensi|salar|disponibilidad|notice/i;

/** Nombre corto del ATS para el seguimiento (sin datos personales). */
function atsOf(url) {
  try {
    return self.MARU_ATS.atsDomain(new URL(url).hostname).split(".")[0];
  } catch {
    return "";
  }
}

/**
 * Sólo se completan los frames de la misma página, de un sitio de postulación conocido o que piden
 * datos de postulación: nunca widgets de terceros (newsletters, chats) que recibirían tus datos.
 */
function ownFrame(result, topOrigin) {
  const origin = result.origin;
  if (!origin || origin === topOrigin) return true;
  try {
    if (self.MARU_ATS.atsDomain(new URL(origin).hostname)) return true;
  } catch {
    return false;
  }
  return result.fields.some((f) => f.tipo === "archivo" || APPLY_WORDS.test(`${f.etiqueta} ${f.ayuda || ""}`));
}

/* ---------- La postulación que la persona armó en Maru para esta vacante ---------- */

/** La postulación guardada para alguna de las URLs (la pestaña y los frames del formulario). */
function findPostulacion(list, urls) {
  if (!Array.isArray(list)) return null;
  const keys = new Set(urls.map((u) => self.maruJobKey(u)).filter(Boolean));
  return list.find((p) => p && keys.has(p.key)) || null;
}

const safeName = (s) => String(s || "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/**
 * El PDF del CV personalizado. Lo imprime Maru (necesita la sesión de Maru abierta en este Chrome) y queda
 * en caché hasta que la postulación cambie. Si no se puede, se usa el CV base.
 */
async function tailoredCv(server, post) {
  if (!post.cvHtml) return null;
  const name = `CV - ${safeName(post.nombre) || "CV"} - ${safeName(post.company) || "Empresa"}.pdf`;
  const { tailoredPdf } = await chrome.storage.local.get("tailoredPdf");
  if (tailoredPdf && tailoredPdf.key === post.key && tailoredPdf.updatedAt === post.updatedAt) return { name, mime: "application/pdf", base64: tailoredPdf.base64 };
  try {
    const res = await fetch(`${server}/api/export/pdf`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ html: post.cvHtml, padY: post.padY }),
    });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const base64 = btoa(bin);
    await chrome.storage.local.set({ tailoredPdf: { key: post.key, updatedAt: post.updatedAt, base64 } });
    return { name, mime: "application/pdf", base64 };
  } catch {
    return null;
  }
}

/* ---------- Cupo del plan gratis ---------- */

const today = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);

/** Guarda cuántos usos quedan hoy (lo muestra el popup). */
async function saveQuota(data) {
  if (typeof data.remaining !== "number") return chrome.storage.local.remove("quota");
  await chrome.storage.local.set({ quota: { remaining: data.remaining, limit: data.limit, day: today() } });
}

/** El link a los planes se ofrece una sola vez por día, para no insistir. */
async function upgradeOnce() {
  const { upgradeShown } = await chrome.storage.local.get("upgradeShown");
  if (upgradeShown === today()) return false;
  await chrome.storage.local.set({ upgradeShown: today() });
  return true;
}

function quotaLine(data) {
  if (typeof data.remaining !== "number") return "";
  if (data.remaining === 0) return "Era tu último autocompletado gratis de hoy.";
  return data.remaining === 1 ? "Te queda 1 uso hoy." : `Te quedan ${data.remaining} usos hoy.`;
}

/* ---------- Completar ---------- */

/** ¿Está el panel de Maru en esta pestaña (launcher.js)? Ahí se muestran el progreso y el resultado, sin avisos sueltos. */
async function hasPanel(tabId) {
  const [r] = await run(tabId, () => !!(window.__maruLauncher && window.__maruLauncher.panel), [], [0]).catch(() => []);
  return !!(r && r.result);
}

/** Progreso del autocompletado: en el panel, si está; si no, un aviso en la página. */
async function notify(tabId, panel, message) {
  if (panel) return chrome.tabs.sendMessage(tabId, { type: "maru-panel", progress: message }).catch(() => {});
  return toast(tabId, message, { sticky: true });
}

async function fillTab(tab, panel = false) {
  if (!tab || !tab.id || !/^(https?|file):/.test(tab.url || "")) {
    throw new UserError("Abrí el formulario de postulación en esta pestaña y probá de nuevo.");
  }
  const { profile, cv, extras, datos, server, postulaciones } = await settings();
  if (!profile) throw new UserError("Primero cargá tu CV: tocá el ícono de Maru en la barra de Chrome.");

  const tabId = tab.id;
  await inject(tabId);
  const blocked = await missingAtsPermissions(tabId);
  progress("Leyendo el formulario…");
  await notify(tabId, panel, "Maru está leyendo el formulario…");

  const allScans = await run(tabId, () => window.__maru.scan());
  const topOrigin = ((allScans.find((s) => s.frameId === 0) || {}).result || {}).origin;
  const scans = allScans.filter((s) => s.frameId === 0 || ownFrame(s.result, topOrigin));
  const fields = [];
  for (const { frameId, result } of scans) {
    for (const f of result.fields) fields.push({ ...f, id: `${frameId}:${f.id}` });
  }
  if (!fields.length) {
    if (blocked.length) throw new UserError(blockedMessage(blocked));
    throw new UserError("No encontramos campos vacíos para completar. Si el formulario aparece al tocar “Postularme”, abrilo y probá de nuevo.");
  }
  const top = (scans.find((s) => s.frameId === 0) || {}).result || { title: "", text: "" };

  // ¿Ya preparó esta postulación en Maru? Se busca por la pestaña y por los frames (Greenhouse embebido, etc.).
  const frameUrls = scans.map((s) => s.result.url).filter(Boolean);
  // Si no, la de la misma empresa (aviso en LinkedIn y formulario en el sitio de la empresa, por ejemplo).
  const exact = findPostulacion(postulaciones, [tab.url, ...frameUrls]);
  const post = exact || self.maruMatchByCompany(postulaciones, { urls: [tab.url, ...frameUrls], title: top.title, text: top.text });
  const byCompany = !!post && !exact;
  let attach = cv;
  let tailored = false;
  if (post) {
    progress("Preparando tu CV personalizado…");
    const pdf = await tailoredCv(server, post);
    if (pdf) {
      attach = pdf;
      tailored = true;
    }
  }

  progress(`Completando ${fields.length} campos…`);
  await notify(tabId, panel, `Maru está completando ${fields.length} campos…`);
  let res;
  try {
    res = await fetch(`${server}/api/autofill`, {
      method: "POST",
      // Con la sesión de Maru abierta en Chrome, el cupo se cuenta en tu cuenta (y respeta tu plan).
      credentials: "include",
      headers: {
        "content-type": "application/json",
        "X-Maru-Install": await installId(),
        "X-Maru-Version": chrome.runtime.getManifest().version,
        ...(fromStore() ? { "X-Maru-Source": "store" } : {}),
      },
      body: JSON.stringify({
        profile,
        extras: (extras || "").slice(0, 4000),
        hasCv: !!attach,
        page: { url: tab.url.slice(0, 2000), title: top.title.slice(0, 500), text: top.text },
        fields: fields.slice(0, 250),
        ...(post
          ? {
              postulacion: {
                empresa: String(post.company || "").slice(0, 200),
                puesto: String(post.title || "").slice(0, 300),
                motivacion: String(post.motivacion || "").slice(0, 4000),
                respuestas: (post.respuestas || []).slice(0, 20).map((r) => ({ pregunta: String(r.pregunta).slice(0, 500), respuesta: String(r.respuesta).slice(0, 4000) })),
              },
            }
          : {}),
      }),
    });
  } catch {
    throw new UserError(`No pudimos conectar con Maru (${server}). Revisá tu conexión y probá de nuevo.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Sin la sesión de Maru en este Chrome: el autocompletado usa IA y exige cuenta.
    if (data.code === "AUTH_REQUIRED") {
      const login = data.loginUrl || `${server}/api/auth/google?next=/extension`;
      throw new UserError(data.error || "Para usar la extensión, ingresá en Maru con Google en este Chrome.", [{ label: "Ingresar en Maru", href: login }]);
    }
    if (data.code === "PLAN_LIMIT") {
      await saveQuota({ remaining: 0, limit: data.limit });
      const actions = data.upgradeUrl && (await upgradeOnce()) ? [{ label: "Ver planes", href: data.upgradeUrl }] : [];
      throw new UserError(data.error || "Llegaste al límite gratis de hoy.", actions);
    }
    throw new UserError(data.error || "Algo falló del lado de Maru. Probá de nuevo.");
  }
  await saveQuota(data);

  // Igualdad de oportunidades: no viajan al servidor (que nunca las contesta). Si la persona las activó en «Tus datos
  // para formularios», la extensión elige la opción del formulario con lo que guardó (o «Prefiero no responder»).
  const answered = new Set((data.answers || []).map((a) => a.id));
  const local = self.MARU_DATOS.eeoAnswers(fields, datos).filter((a) => !answered.has(a.id));

  // Cada frame recibe sólo sus respuestas.
  const byFrame = new Map();
  for (const a of [...(data.answers || []), ...local]) {
    const [frame, id] = [Number(a.id.split(":")[0]), a.id.slice(a.id.indexOf(":") + 1)];
    if (!byFrame.has(frame)) byFrame.set(frame, []);
    byFrame.get(frame).push({ ...a, id });
  }
  const total = { completados: 0, revisar: 0, pendientes: 0 };
  const items = [];
  for (const { frameId } of scans) {
    const answers = byFrame.get(frameId) || [];
    const withCv = answers.some((a) => a.valor === "cv") ? attach : null;
    const pass = scans.find((s) => s.frameId === frameId).result.pass;
    const [r] = await run(tabId, (a, c, p) => window.__maru.apply(a, c, p), [answers, withCv, pass], [frameId]);
    if (r) {
      for (const k of Object.keys(total)) total[k] += r.result[k];
      for (const it of r.result.items || []) items.push({ ...it, id: `${frameId}:${it.id}` });
    }
  }

  const page = { url: tab.url, title: top.title || tab.title || "" };
  const lines = [summarize(total)];
  if (byCompany) {
    // Se eligió por la empresa, no por el link: se dice cuál, por si es otro puesto de la misma empresa.
    const which = [post.title, post.company].filter(Boolean).join(" · ");
    lines.unshift(`Usamos ${tailored ? "tu CV personalizado" : "lo que preparaste en Maru"} para ${which}: lo reconocimos por la empresa. Si es otro puesto, revisá el CV adjunto y las respuestas.`);
  } else if (tailored) lines.unshift(`Usamos tu CV personalizado para ${post.company || "esta vacante"}.`);
  else if (post) lines.unshift("Usamos lo que preparaste en Maru para esta vacante. Para adjuntar tu CV personalizado, ingresá en Maru en este Chrome.");
  if (blocked.length) lines.push(`Una parte del formulario está dentro de ${blocked.join(", ")}: para completarla, tocá el ícono de Maru y aceptá el permiso.`);
  const quota = quotaLine(data);
  if (quota) lines.push(quota);
  // Hay una versión nueva: se avisa en el resumen y en el popup (desde la Store, Chrome la actualiza sola).
  if (data.update && data.update.latest) {
    await chrome.storage.local.set({ update: data.update });
    if (!fromStore()) lines.push(`Hay una versión nueva de Maru (${data.update.latest}): bajala en ${data.update.url}.`);
  }
  const actions = post ? [] : [{ label: "Personalizá tu CV para esta vacante", href: `${server}/postulacion?${new URLSearchParams({ url: tab.url })}#empezar`, secondary: true }];
  const summary = lines.join("\n");
  if (!panel) await toast(tabId, summary, { actions });

  // Queda atento al envío para ofrecer guardarla en el seguimiento (nunca envía nada).
  await chrome.storage.session.set({
    [`track:${tabId}`]: {
      page,
      company: post ? post.company : "",
      title: post ? post.title : "",
      jobUrl: post && /^https?:\/\//.test(post.jobUrl || "") ? post.jobUrl : "",
      ats: atsOf(tab.url) || atsOf(frameUrls[0] || ""),
      at: Date.now(),
      asked: false,
    },
  });
  // El paso «Formulario con la extensión» queda anotado en la tarjeta del seguimiento (sin sesión, no pasa nada).
  if (total.completados) trackFilled(page, post);
  await run(tabId, () => window.__maru.watch(), [], [0]).catch(() => {});

  // Primero lo que falta completar, después lo que hay que revisar.
  items.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "falta" ? 1 : -1));
  return { ...total, items, summary, tailored, company: post ? post.company : "", page, remaining: data.remaining, limit: data.limit };
}

/** El formulario está embebido desde un ATS sin permiso: el permiso se pide desde el popup (necesita el clic). */
function blockedMessage(domains) {
  return `El formulario está dentro de ${domains.join(", ")}. Tocá el ícono de Maru, después «Completar esta postulación» y aceptá el permiso para ese sitio.`;
}

function summarize({ completados, revisar, pendientes }) {
  if (!completados) return "No encontramos datos de tu CV para estos campos. Completalos vos o sumá datos extra en Maru.";
  const verdes = completados - revisar;
  const lines = [`Listo: completamos ${completados} ${completados === 1 ? "campo" : "campos"}${verdes && revisar ? ` (${verdes} en verde)` : revisar ? "" : " (en verde)"}.`];
  if (revisar) lines.push(revisar === 1 ? "Revisá el marcado en amarillo: Maru lo redactó o dedujo." : `Revisá los ${revisar} marcados en amarillo: Maru los redactó o dedujo.`);
  if (pendientes) lines.push(`${pendientes === 1 ? "Queda 1 obligatorio" : `Quedan ${pendientes} obligatorios`} para completar vos.`);
  lines.push("Revisá todo y enviá cuando quieras.");
  return lines.join("\n");
}

/** Pestañas que se están completando: un segundo pedido mientras corre el primero mezclaría los campos. */
const running = new Set();

/**
 * Completa la pestaña. `fromPanel`: lo pidió el panel de Maru, que muestra el resultado. Si se pidió desde el ícono
 * o con Alt+Shift+M y la página tiene el panel, el resultado también va al panel (y no hay aviso suelto).
 */
async function fillActiveTab(given, fromPanel = false) {
  const [tab] = given ? [given] : await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab && tab.id && running.has(tab.id)) return { error: "Ya estoy completando este formulario: esperá unos segundos." };
  const panel = !!(tab && tab.id) && (fromPanel || (await hasPanel(tab.id)));
  if (tab && tab.id) {
    running.add(tab.id);
    badge.working(tab.id);
  }
  try {
    const result = await fillTab(tab, panel);
    if (tab && tab.id) badge.done(tab.id, result.completados);
    if (panel && !fromPanel) chrome.tabs.sendMessage(tab.id, { type: "maru-panel", result }).catch(() => {});
    return result;
  } catch (err) {
    const message = err instanceof UserError ? err.message : "Algo salió mal. Recargá la página y probá de nuevo.";
    if (!(err instanceof UserError)) console.error(err);
    if (tab && tab.id) {
      badge.error(tab.id);
      if (panel && !fromPanel) chrome.tabs.sendMessage(tab.id, { type: "maru-panel", result: { error: message } }).catch(() => {});
      else if (!panel) await toast(tab.id, message, { error: true, actions: (err instanceof UserError && err.actions) || [] });
    }
    return { error: message };
  } finally {
    if (tab && tab.id) running.delete(tab.id);
  }
}

/* ---------- Seguimiento al enviar ---------- */

/** Ofrece guardar la postulación una sola vez por pestaña, cuando la página muestra que se envió. */
async function offerTracking(tabId) {
  const k = `track:${tabId}`;
  const { [k]: pending } = await chrome.storage.session.get(k);
  if (!pending || pending.asked || Date.now() - pending.at > 60 * 60 * 1000) return;
  await chrome.storage.session.set({ [k]: { ...pending, asked: true } });
  await toast(tabId, "¿La enviaste? Guardala en tu seguimiento para no perderle el rastro.", {
    sticky: true,
    actions: [{ label: "Guardar en mi seguimiento", message: { type: "track" } }],
  });
}

/** Guarda la postulación en el seguimiento de la cuenta; sin sesión, abre el seguimiento de Maru como antes. */
async function trackApplication(tabId, page, extra = {}) {
  const { server } = await settings();
  try {
    const res = await fetch(`${server}/api/tracking/application`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        url: page.url,
        title: (extra.title || page.title || "").slice(0, 300),
        company: (extra.company || "").slice(0, 200),
        ats: extra.ats || "",
        ...(/^https?:\/\//.test(extra.jobUrl || "") ? { jobUrl: extra.jobUrl } : {}),
      }),
    });
    if (res.ok) {
      if (tabId) await toast(tabId, "Guardada en tu seguimiento como Postulada.");
      return { ok: true };
    }
  } catch {
    // sin conexión: se abre el seguimiento de Maru
  }
  const q = new URLSearchParams({ add: page.url, title: (page.title || "").slice(0, 200) });
  await chrome.tabs.create({ url: `${server}/seguimiento?${q}` });
  return { ok: true, opened: true };
}

// Con activeTab no se puede volver a inyectar después de navegar: la confirmación se detecta en la misma
// página (watch). Si el envío lleva a otra página, queda el botón «Guardar en mi seguimiento» del popup.
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session.remove(`track:${tabId}`).catch(() => {});
});

/* ---------- Seguimiento en la cuenta (0.7.0) ---------- */

/** Manda algo al seguimiento de la cuenta. Sin sesión o sin conexión devuelve false y no molesta a la persona. */
async function postTracking(path, body) {
  const { server } = await settings();
  try {
    const res = await fetch(`${server}${path}`, { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return res.ok;
  } catch {
    return false;
  }
}

/** La extensión completó el formulario: suma el paso «Formulario con la extensión» a la tarjeta, sin moverla. */
function trackFilled(page, post) {
  return postTracking("/api/tracking/application", {
    url: page.url,
    title: String((post && post.title) || page.title || "").slice(0, 300),
    company: String((post && post.company) || "").slice(0, 200),
    ...(post && /^https?:\/\//.test(post.jobUrl || "") ? { jobUrl: post.jobUrl } : {}),
    stage: "completada",
  });
}

/** Invitado o conectado en LinkedIn = invitación enviada en el seguimiento. «Respondió» lo marca la persona en Maru. */
/** Embudo de la página de contactos (0.8.2) → estado en el seguimiento. */
const CONTACT_STATUS = { invitado: "enviada", conectado: "enviada", mensaje: "mensaje", descartado: "descartado" };

/** Lo que va al seguimiento de un set de contactos: nombre, cargo, rol, link, invitación y estado. Nada más. */
function contactsPayload(set) {
  const contacts = (set.contactos || [])
    .map((c) => ({ c, url: profileUrl(c.url) }))
    .filter(({ c, url }) => url && c.nombre)
    .slice(0, 20)
    .map(({ c, url }) => ({
      url,
      name: String(c.nombre).slice(0, 120),
      role: String(c.cargo || "").slice(0, 200),
      kind: String(c.rol || c.tipo || "").slice(0, 40),
      ...(c.nota ? { note: String(c.nota).slice(0, 600) } : {}),
      status: CONTACT_STATUS[c.estado] || "pendiente",
    }));
  const post = set.postulacion || {};
  return {
    url: set.page && set.page.url,
    ...(/^https?:\/\//.test(set.jobUrl || "") ? { jobUrl: set.jobUrl } : {}),
    title: String(set.puesto || post.puesto || "").slice(0, 300),
    company: String(set.empresa || post.empresa || "").slice(0, 200),
    contacts,
  };
}

/** Los responsables de esta vacante quedan en la tarjeta del seguimiento (al terminar la búsqueda y al invitar). */
async function syncContacts(key) {
  const set = (await contactSets()).find((s) => s.key === key);
  if (!set || set.estado !== "listo" || !set.page || !(set.contactos || []).length) return false;
  const body = contactsPayload(set);
  if (!body.contacts.length) return false;
  return postTracking("/api/tracking/contacts", body);
}

/* ---------- Contactos de la vacante en LinkedIn ---------- */

// La persona toca «Contactos de esta vacante» en el popup: se lee la vacante de esta pestaña (activeTab) y se abre
// la página de contactos de Maru, que busca en su LinkedIn y le prepara cada invitación. Maru nunca envía invitaciones.
const LINKEDIN = "https://www.linkedin.com/*";
const MAX_CONTACT_SETS = 10;

/** Clave de la vacante para sus contactos. En LinkedIn, el id del aviso (la búsqueda de empleos cambia de URL con cada uno). */
function contactKey(raw) {
  try {
    const u = new URL(raw);
    if (/(^|\.)linkedin\.com$/i.test(u.hostname)) {
      const id = u.searchParams.get("currentJobId") || (u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d+)/) || [])[1];
      if (id) return `linkedin:${id}`;
    }
  } catch {
    return "";
  }
  return self.maruJobKey(raw);
}

/** Igual que en linkedin.js: https://www.linkedin.com/in/<slug>/, o "" si no es un perfil. */
function profileUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || !/(^|\.)linkedin\.com$/i.test(u.hostname)) return "";
    const m = u.pathname.match(/^\/in\/([^/]+)/);
    return m ? `https://www.linkedin.com/in/${m[1].toLowerCase()}/` : "";
  } catch {
    return "";
  }
}

async function contactSets() {
  const { contactSets: sets } = await chrome.storage.local.get("contactSets");
  return Array.isArray(sets) ? sets : [];
}

/** Texto de la vacante. En LinkedIn, sólo el detalle del aviso (la lista de al lado tiene otros avisos). */
function readJobPage() {
  const detail = /(^|\.)linkedin\.com$/.test(location.hostname)
    ? document.querySelector(".jobs-search__job-details--container, .jobs-details, .job-view-layout, .jobs-description")
    : null;
  const el = detail || document.body;
  return { url: location.href, title: document.title, text: String((el && el.innerText) || "").slice(0, 20000) };
}

async function startContacts(given) {
  const [tab] = given ? [given] : await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id || !/^https?:/.test(tab.url || "")) throw new UserError("Abrí el aviso de la vacante en esta pestaña y probá de nuevo.");
  const key = contactKey(tab.url) || tab.url;
  const sets = await contactSets();
  const existing = sets.find((s) => s.key === key);
  // Ya tiene contactos para esta vacante: se abren sin volver a buscar (no gasta un uso).
  if (!existing || existing.estado === "error" || existing.estado === "nuevo") {
    const [r] = await run(tab.id, readJobPage, [], [0]);
    const page = r && r.result;
    if (!page || page.text.trim().length < 200) throw new UserError("No encontramos la vacante en esta pestaña. Abrí el aviso completo y probá de nuevo.");
    const { postulaciones } = await settings();
    const post = findPostulacion(postulaciones, [tab.url]) || self.maruMatchByCompany(postulaciones, { urls: [tab.url], title: page.title, text: page.text });
    const set = {
      key,
      estado: "nuevo",
      page: { url: page.url.slice(0, 2000), title: page.title.slice(0, 500), text: page.text },
      ...(post ? { postulacion: { empresa: String(post.company || "").slice(0, 200), puesto: String(post.title || "").slice(0, 300) } } : {}),
      ...(post && /^https?:\/\//.test(post.jobUrl || "") ? { jobUrl: post.jobUrl.slice(0, 2000) } : {}),
      contactos: [],
      at: Date.now(),
    };
    await chrome.storage.local.set({ contactSets: [set, ...sets.filter((s) => s.key !== key)].slice(0, MAX_CONTACT_SETS) });
  }
  await chrome.tabs.create({ url: chrome.runtime.getURL(`contactos.html?key=${encodeURIComponent(key)}`), index: tab.index + 1 });
  return { ok: true };
}

/* ---------- «Contactar responsables» desde el seguimiento de Maru (0.7.1) ---------- */

const foldText = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * El set de contactos que la extensión ya armó para una tarjeta del seguimiento: por el link del aviso (el de LinkedIn
 * o el del ATS) o, si no coincide, por empresa y puesto. Sólo sets que ya buscaron (o están buscando): abrir uno
 * «nuevo» arrancaría una búsqueda y gastaría un uso.
 */
function findContactSet(sets, job) {
  const usable = (sets || []).filter((s) => s && s.key && (s.estado === "listo" || s.estado === "buscando"));
  const url = String((job && job.jobUrl) || "");
  const keys = new Set([contactKey(url), self.maruJobKey(url)].filter(Boolean));
  if (keys.size) {
    const byUrl = usable.find((s) => keys.has(s.key) || [s.page && s.page.url, s.jobUrl].some((u) => u && (keys.has(contactKey(u)) || keys.has(self.maruJobKey(u)))));
    if (byUrl) return byUrl;
  }
  const company = foldText(job && job.company);
  const title = foldText(job && job.title);
  if (!company || !title) return null;
  const same = usable.filter((s) => {
    const post = s.postulacion || {};
    return foldText(s.empresa || post.empresa) === company && foldText(s.puesto || post.puesto) === title;
  });
  // Dos sets con la misma empresa y puesto (avisos distintos): mejor la guía que abrir el de otra vacante.
  return same.length === 1 ? same[0] : null;
}

/** Abre la página de contactos de esa vacante al lado de la pestaña de Maru. Devuelve si había contactos para abrir. */
async function openContactsFor(job, tab) {
  const set = findContactSet(await contactSets(), job);
  if (!set) return { ok: false };
  await chrome.tabs.create({ url: chrome.runtime.getURL(`contactos.html?key=${encodeURIComponent(set.key)}`), ...(tab && typeof tab.index === "number" ? { index: tab.index + 1 } : {}) });
  return { ok: true };
}

/** La persona apretó «Enviar» en la invitación (Maru no la envía): el contacto queda como invitado. */
async function markInvited(url) {
  const target = profileUrl(url);
  if (!target) return;
  const sets = await contactSets();
  const changed = new Set();
  for (const set of sets) {
    for (const c of set.contactos || []) {
      // Sólo avanza: si ya le mandó el mensaje, no vuelve a «Invitación enviada».
      if (c.url === target && (!c.estado || c.estado === "sugerido" || c.estado === "preparada")) {
        c.estado = "invitado";
        changed.add(set.key);
      }
    }
  }
  if (!changed.size) return;
  await chrome.storage.local.set({ contactSets: sets });
  for (const key of changed) await syncContacts(key);
}

/* ---------- Botón de Maru en los portales (launcher.js, 0.6.0) ---------- */

// En los portales con permiso, launcher.js se carga solo y muestra «Completar con Maru». Se registra al vuelo con
// los permisos que la persona ya dio: el manifest no pide sitios nuevos, así que actualizar no desactiva la extensión.
const LAUNCHER_ID = "maru-launcher";

async function syncLauncher() {
  const { origins } = await chrome.permissions.getAll();
  const matches = self.MARU_ATS.launcherMatches(origins);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [LAUNCHER_ID] }).catch(() => []);
  if (!matches.length) {
    if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [LAUNCHER_ID] });
    return [];
  }
  const script = { id: LAUNCHER_ID, matches, js: ["launcher.js"], runAt: "document_idle", allFrames: false, persistAcrossSessions: true };
  if (existing.length) await chrome.scripting.updateContentScripts([script]);
  else await chrome.scripting.registerContentScripts([script]);
  return matches;
}

const syncLauncherQuietly = () => syncLauncher().catch((err) => console.error("launcher", err));
chrome.runtime.onInstalled.addListener(syncLauncherQuietly);
chrome.runtime.onStartup.addListener(syncLauncherQuietly);
chrome.permissions.onAdded.addListener(syncLauncherQuietly);
chrome.permissions.onRemoved.addListener(syncLauncherQuietly);

/** El mensaje viene del botón de Maru, en la página principal de un portal con permiso. */
function fromLauncher(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || !sender.tab.id || sender.frameId !== 0) return false;
  try {
    const { hostname, origin } = new URL(sender.tab.url);
    // En los portales con permiso, o en una pestaña donde la persona tocó el ícono de Maru (0.8.4).
    return !!self.MARU_ATS.atsDomain(hostname) || summoned.get(sender.tab.id) === origin;
  } catch {
    return false;
  }
}

/* ---------- El ícono de Maru abre el panel (0.8.4) ---------- */

// Antes el ícono abría un menú aparte del panel de la derecha. Desde la 0.8.4 abre (o cierra) el mismo panel en la
// pestaña, con todo: activar los portales, el CV, tus datos, contactos y el seguimiento. El menú (popup.html) queda
// para lo que Chrome sólo deja hacer desde ahí con un clic (dar permisos, cargar el CV) y para las páginas donde no se
// puede mostrar el panel (las de Chrome, la Web Store).

/** Pestañas donde la persona abrió el panel con el ícono: tabId → origen (activeTab vale para ese origen). */
const summoned = new Map();
const sessionStore = chrome.storage.session;
const summonedReady = sessionStore
  ? sessionStore
      .get("summoned")
      .then(({ summoned: saved }) => {
        for (const [id, origin] of Object.entries(saved || {})) summoned.set(Number(id), origin);
      })
      .catch(() => {})
  : Promise.resolve();
const saveSummoned = () => (sessionStore ? sessionStore.set({ summoned: Object.fromEntries(summoned) }).catch(() => {}) : Promise.resolve());

/** Abre el menú de Maru. `motivo` le dice qué mostrar primero (activar, cv, contactos). */
async function openMenu(tab, motivo = "") {
  const popup = `popup.html${motivo ? `?motivo=${encodeURIComponent(motivo)}` : ""}`;
  try {
    await chrome.action.setPopup({ tabId: tab.id, popup });
    await chrome.action.openPopup(tab.windowId ? { windowId: tab.windowId } : undefined);
  } catch {
    // Chrome anterior a la 127 o sin ventana con foco: el menú como página.
    const extra = `pagina=1${tab.id ? `&tab=${tab.id}` : ""}`;
    await chrome.tabs.create({ url: chrome.runtime.getURL(`${popup}${motivo ? "&" : "?"}${extra}`), ...(typeof tab.index === "number" ? { index: tab.index + 1 } : {}) });
  } finally {
    // Así el próximo clic en el ícono vuelve a abrir el panel.
    chrome.action.setPopup({ tabId: tab.id, popup: "" }).catch(() => {});
  }
  return { ok: true, menu: true };
}

chrome.action?.onClicked?.addListener(async (tab) => {
  if (!tab || !tab.id || !/^https?:/.test(tab.url || "")) return openMenu(tab || {});
  try {
    await summonedReady;
    summoned.set(tab.id, new URL(tab.url).origin);
    saveSummoned();
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["launcher.js"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__maruLauncher && window.__maruLauncher.summon() });
  } catch {
    // Páginas donde Chrome no deja correr extensiones (la Web Store, por ejemplo).
    summoned.delete(tab.id);
    saveSummoned();
    openMenu(tab);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (summoned.delete(tabId)) saveSummoned();
});

/* ---------- Panel de Maru en los portales (launcher.js, 0.7.2; rediseñado en la 0.8.0) ---------- */

const PANEL_MESSAGES = new Set(["panel-state", "preview-tab", "focus-field", "view-cv", "open-maru", "open-datos", "applied-tab", "open-menu"]);

const fmtDay = (t) => (t ? new Date(t).toLocaleDateString("es-AR", { day: "numeric", month: "short" }) : "");
const extOf = (name) => (String(name || "").match(/\.(\w{2,4})$/) || [, "pdf"])[1].toUpperCase();

/** Las URLs del aviso: la pestaña y, si Maru la armó para el link de otra bolsa, el de la postulación. */
async function panelContext(tab, page) {
  const { profile, cv, server, postulaciones, extras, datos } = await settings();
  const url = tab.url || "";
  const exact = findPostulacion(postulaciones, [url]);
  const post = exact || (page ? self.maruMatchByCompany(postulaciones, { urls: [url], title: page.title || "", text: page.text || "" }) : null);
  return { profile, cv, server, post, extras: extras || "", datos, url };
}

/** El CV que se va a adjuntar, como lo muestra el panel. */
function cvInfo({ cv, post, server, url, profile }) {
  if (post && post.cvHtml) return { kind: "tailored", title: `CV a medida · ${post.title || "esta vacante"}`, sub: `Armado en Maru el ${fmtDay(post.updatedAt)}`, ext: "PDF", canView: true };
  const tailorUrl = `${server}/postulacion?${new URLSearchParams({ url })}#empezar`;
  if (cv) return { kind: "general", title: `Tu CV · ${cv.name}`, sub: "El que cargaste en Maru", ext: extOf(cv.name), canView: true, tailorUrl };
  if (profile) return { kind: "site", title: "Tu CV de Maru", sub: "Sin archivo para adjuntar: el adjunto lo agregás vos", ext: "CV", canView: false, tailorUrl };
  return null;
}

/** Postulaciones que la persona marcó como enviadas desde el panel («Ya la envié»), por clave de aviso. */
async function appliedJobs() {
  const { appliedJobs: saved } = await chrome.storage.local.get("appliedJobs");
  return saved && typeof saved === "object" ? saved : {};
}

async function panelState(tab, page) {
  const ctx = await panelContext(tab, page);
  const key = contactKey(ctx.url) || ctx.url;
  const applied = (await appliedJobs())[self.maruJobKey(ctx.url)];
  const set = (await contactSets()).find((s) => s.key === key && s.estado === "listo");
  const contacts = set ? set.contactos || [] : [];
  const invited = contacts.filter((c) => c.estado === "invitado" || c.estado === "conectado" || c.estado === "mensaje").length;
  const post = ctx.post;
  const { quota } = await chrome.storage.local.get("quota");
  const datos = ctx.datos || (ctx.extras ? self.MARU_DATOS.fromExtras(ctx.extras) : null);
  // Para el inicio del panel (0.8.4): portales activos, quién sos y el atajo de teclado.
  const { origins = [] } = await chrome.permissions.getAll().catch(() => ({}));
  const [cmd] = await chrome.commands.getAll().catch(() => []);
  return {
    portales: { activos: self.MARU_ATS.launcherMatches(origins).length, total: self.MARU_ATS.ATS_DOMAINS.length },
    persona: ctx.profile ? { nombre: String(ctx.profile.nombre || ""), titulo: String(ctx.profile.titulo || "") } : null,
    atajo: (cmd && cmd.shortcut) || "",
    profile: !!ctx.profile,
    match: post && typeof post.match === "number" ? post.match : null,
    quota: quota && quota.day === today() && typeof quota.remaining === "number" ? quota.remaining : null,
    datos: self.MARU_DATOS.status(datos),
    job: { title: (post && post.title) || (page && page.title) || "", company: (post && post.company) || (page && page.company) || "" },
    cv: cvInfo(ctx),
    steps: [
      { label: "CV a medida", done: !!(post && post.cvHtml) },
      { label: applied ? `Postulación enviada el ${fmtDay(applied)}` : "Postulación sin enviar", done: !!applied },
      { label: invited ? `Responsables contactados: ${invited} de ${contacts.filter((c) => c.estado !== "descartado").length}` : "Responsables sin contactar", done: invited > 0 },
    ],
  };
}

const DEMOGRAPHIC = /gender|g[eé]nero|sexo\b|pronoun|pronombre|race|raza|ethnic|etnia|hispanic|latino|veteran|disab|discapac|sexual orientation|orientaci[oó]n sexual|transgender/i;
const CONSENT = /consent|acepto|accept|agree|privacy|privacidad|t[eé]rminos|terms|acknowledg|certif|declaro|autorizo|gdpr|data processing|tratamiento de (mis )?datos/i;
const PERSONAL = [
  ["Pretensión salarial", /salar|compensa|pretensi|remunera|sueldo|expected pay|pay expectation/i, /pretensi|salar|sueldo|remunera|usd|ars|\$/i],
  ["Disponibilidad", /notice|availab|disponib|preaviso/i, /disponib|notice|preaviso|inmediat/i],
  ["Fecha de inicio", /start date|earliest start|fecha de (inicio|ingreso)|when can you start|cu[aá]ndo (pod[eé]s|puedes) empezar/i, /fecha de inicio|start|empezar|ingreso/i],
  ["Permiso de trabajo", /authori[sz]|work permit|visa|sponsor|permiso de trabajo|right to work|citizenship|ciudadan/i, /permiso|visa|sponsor|ciudadan|authori/i],
  ["Modalidad", /remote|remoto|hybrid|h[ií]brido|on-?site|presencial|relocat|reubica/i, /modalidad|remoto|h[ií]brido|presencial|relocat/i],
  ["Cómo te enteraste", /how did you hear|c[oó]mo te enteraste|\bsource\b|referr|referido/i, /enter[eé]|hear|linkedin|referid/i],
];

/**
 * Vista previa del panel: qué va a completar Maru y de dónde sale, con la lectura del formulario (sin IA ni cupo).
 * De tu CV, respuestas (las que armaste en Maru, o que Maru redacta), tus datos para formularios y lo que te toca a vos.
 */
function classifyFields(fields, { extras = "", post = null, datos = null } = {}) {
  const cv = [];
  const answers = [];
  const data = [];
  const you = [];
  const eeo = [];
  const eeoOn = !!(datos && datos.eeo && datos.eeo.activo);
  const shortLabel = (f) => String(f.etiqueta || "").replace(/\s*[*:]+\s*$/, "").slice(0, 70) || "Campo sin nombre";
  for (const f of fields) {
    const text = `${f.etiqueta || ""} ${f.ayuda || ""}`;
    if (eeoOn && ["seleccion", "opcion_unica", "multiple"].includes(f.tipo) && self.MARU_DATOS.isEeo(text)) {
      eeo.push({ f, name: self.MARU_DATOS.isEeo(text).label });
      continue;
    }
    if (DEMOGRAPHIC.test(text) || (f.tipo === "casilla" && CONSENT.test(text))) {
      you.push({ f, why: "demografia" });
      continue;
    }
    const personal = PERSONAL.find(([, re]) => re.test(text));
    if (personal) {
      if (personal[2].test(extras)) data.push({ f, name: personal[0] });
      else you.push({ f, why: "dato", name: personal[0] });
      continue;
    }
    if (f.tipo === "texto_largo" || (/\?/.test(f.etiqueta || "") && f.tipo === "texto")) answers.push({ f });
    else cv.push({ f });
  }
  const names = (list, n = 3) => {
    const out = [...new Set(list.map((x) => x.name || shortLabel(x.f)))];
    return out.length > n ? [...out.slice(0, n), `y ${out.length - n} más`] : out;
  };
  const groups = [];
  if (cv.length) groups.push({ title: "De tu CV", count: cv.length, items: names(cv) });
  if (answers.length) groups.push({ title: post && (post.respuestas || []).length ? "Respuestas que armaste en Maru" : "Respuestas que Maru redacta con tu CV", count: answers.length, items: names(answers, 2) });
  if (data.length) groups.push({ title: "Tus datos para formularios", count: data.length, items: names(data) });
  if (eeo.length) groups.push({ title: "Igualdad de oportunidades (tus respuestas)", count: eeo.length, items: names(eeo) });
  if (you.length) {
    const items = [];
    const missing = you.filter((x) => x.why === "dato");
    if (missing.length) items.push(...names(missing, 2).map((n) => (/^y \d+ más$/.test(n) ? n : `${n} (no está en tus datos)`)));
    if (you.some((x) => x.why === "demografia")) items.push(eeoOn ? "Consentimientos y demografía sin opción conocida: Maru no los toca" : "Demografía y consentimientos: Maru no los toca (podés activarlos en Tus datos)");
    groups.push({ title: "Te toca a vos", count: you.length, items, you: true });
  }
  return { groups, total: cv.length + answers.length + data.length + eeo.length };
}

async function previewTab(tab) {
  const tabId = tab.id;
  await inject(tabId);
  const allScans = await run(tabId, () => window.__maru.scan(true));
  const topOrigin = ((allScans.find((s) => s.frameId === 0) || {}).result || {}).origin;
  const scans = allScans.filter((s) => s.frameId === 0 || ownFrame(s.result, topOrigin));
  const fields = scans.flatMap((s) => s.result.fields);
  const top = (scans.find((s) => s.frameId === 0) || {}).result || { title: "", text: "" };
  const ctx = await panelContext(tab, { title: top.title, text: top.text });
  if (!ctx.profile) throw new UserError("Primero cargá tu CV: tocá el ícono de Maru en la barra de Chrome.");
  const blocked = await missingAtsPermissions(tabId);
  if (!fields.length) {
    if (blocked.length) throw new UserError(blockedMessage(blocked));
    throw new UserError("No encontramos campos vacíos para completar. Si el formulario aparece al tocar «Postularme», abrilo y probá de nuevo.");
  }
  const ats = atsOf(tab.url) || atsOf((scans.find((s) => s.frameId !== 0) || { result: {} }).result.url || "");
  return { ...classifyFields(fields, { extras: ctx.extras, post: ctx.post, datos: ctx.datos }), ats: ats ? ats[0].toUpperCase() + ats.slice(1) : "" };
}

/** Abre el CV que se adjunta (el a medida que imprime Maru, o el que cargó la persona) en una pestaña de la extensión. */
async function viewCv(tab) {
  const ctx = await panelContext(tab, null);
  let file = null;
  if (ctx.post && ctx.post.cvHtml) file = await tailoredCv(ctx.server, ctx.post);
  if (!file && ctx.cv) file = ctx.cv;
  if (!file) throw new UserError("Para ver tu CV a medida, ingresá en Maru en este Chrome.");
  await chrome.storage.session.set({ viewCv: { name: file.name, mime: file.mime, base64: file.base64 } });
  await chrome.tabs.create({ url: chrome.runtime.getURL("cv.html"), index: tab.index + 1 });
  return { ok: true };
}

/** «Ya la envié» en el panel: queda en el seguimiento como Postulada (sin sesión, se abre el seguimiento de Maru). */
async function markAppliedFromPanel(tab, page) {
  const { [`track:${tab.id}`]: pending } = await chrome.storage.session.get(`track:${tab.id}`);
  const ctx = await panelContext(tab, page);
  const post = ctx.post;
  const extra = pending || {
    title: (post && post.title) || (page && page.title) || "",
    company: (post && post.company) || (page && page.company) || "",
    jobUrl: post && /^https?:\/\//.test(post.jobUrl || "") ? post.jobUrl : "",
    ats: atsOf(tab.url),
  };
  const result = await trackApplication(null, (pending && pending.page) || { url: tab.url, title: (page && page.title) || tab.title || "" }, extra);
  const saved = await appliedJobs();
  saved[self.maruJobKey(tab.url)] = Date.now();
  const recent = Object.entries(saved).sort((a, b) => b[1] - a[1]).slice(0, 200);
  await chrome.storage.local.set({ appliedJobs: Object.fromEntries(recent) });
  return result;
}

async function panelMessage(msg, tab) {
  if (msg.type === "panel-state") return panelState(tab, msg.page && typeof msg.page === "object" ? cleanPage(msg.page) : null);
  if (msg.type === "open-menu") return openMenu(tab, ["activar", "cv", "contactos"].includes(msg.motivo) ? msg.motivo : "");
  if (msg.type === "preview-tab") return previewTab(tab);
  if (msg.type === "focus-field") {
    const id = String(msg.id || "");
    const frame = Number(id.split(":")[0]);
    if (!Number.isInteger(frame) || !id.includes(":")) return { ok: false };
    const label = String(msg.label || "").slice(0, 200);
    const fid = id.slice(id.indexOf(":") + 1);
    const go = (frames) => run(tab.id, (f, l) => !!(window.__maru && window.__maru.focusField(f, l)), [fid, label], frames).catch(() => []);
    // Si el iframe se recargó y perdió el campo, se prueba en la página principal por la etiqueta.
    let found = (await go([frame])).some((r) => r.result);
    if (!found && frame !== 0) found = (await go([0])).some((r) => r.result);
    return { ok: found };
  }
  if (msg.type === "view-cv") return viewCv(tab);
  if (msg.type === "open-maru") {
    const { server } = await settings();
    let path = "/";
    if (msg.path === "/seguimiento") path = "/seguimiento";
    // La carta de presentación para este aviso: la arma Maru en el sitio, con el link de la pestaña.
    if (msg.path === "/carta") path = `/carta?${new URLSearchParams({ url: (tab.url || "").slice(0, 2000) })}#empezar`;
    await chrome.tabs.create({ url: `${server}${path}`, index: tab.index + 1 });
    return { ok: true };
  }
  if (msg.type === "open-datos") return openDatos(msg.section, tab);
  if (msg.type === "applied-tab") return markAppliedFromPanel(tab, msg.page && typeof msg.page === "object" ? cleanPage(msg.page) : null);
  return { ok: false };
}

/** Abre «Tus datos para formularios» (en la sección pedida) al lado de la pestaña. */
async function openDatos(section, tab) {
  const sec = ["cv", "trabajo", "preferencias", "eeo"].includes(section) ? section : "";
  await chrome.tabs.create({ url: chrome.runtime.getURL(`datos.html${sec ? `#${sec}` : ""}`), ...(tab && typeof tab.index === "number" ? { index: tab.index + 1 } : {}) });
  return { ok: true };
}

/** Lo que manda el panel sobre la página: sólo texto, con tope de tamaño. */
function cleanPage(p) {
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  return { url: str(p.url, 2000), title: str(p.title, 300), company: str(p.company, 200), text: str(p.text, 20000) };
}

/* ---------- Puente con el sitio de Maru ---------- */

/** Limpia lo que llega del sitio de Maru antes de guardarlo: sólo campos conocidos y con tope de tamaño. */
function cleanPostulaciones(list) {
  if (!Array.isArray(list)) return [];
  const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
  return list.slice(0, 10).filter((p) => p && typeof p.key === "string" && p.key).map((p) => ({
    key: str(p.key, 300),
    jobUrl: str(p.jobUrl, 2000),
    company: str(p.company, 200),
    title: str(p.title, 300),
    nombre: str(p.nombre, 200),
    motivacion: str(p.motivacion, 4000),
    respuestas: Array.isArray(p.respuestas) ? p.respuestas.slice(0, 20).map((r) => ({ pregunta: str(r && r.pregunta, 500), respuesta: str(r && r.respuesta, 4000) })) : [],
    ...(typeof p.cvHtml === "string" && p.cvHtml.length < 600000 ? { cvHtml: p.cvHtml, padY: typeof p.padY === "number" ? p.padY : undefined } : {}),
    ...(typeof p.match === "number" && p.match >= 0 && p.match <= 100 ? { match: Math.round(p.match) } : {}),
    updatedAt: typeof p.updatedAt === "number" ? p.updatedAt : 0,
  }));
}

/** Lo que pide el panel (launcher.js). */
async function launcherMessage(msg, sender) {
  if (PANEL_MESSAGES.has(msg.type)) return panelMessage(msg, sender.tab);
  if (msg.type === "fill-tab") return fillActiveTab(sender.tab, !!msg.panel);
  // El permiso para LinkedIn sólo se puede pedir con un clic en el menú: sin permiso (0.8.4), se abre ahí.
  if (!(await chrome.permissions.contains({ origins: [LINKEDIN] }))) return openMenu(sender.tab, "contactos");
  return startContacts(sender.tab);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return;
  if (msg.type === "fill") {
    fillActiveTab().then(sendResponse);
    return true;
  }
  if (PANEL_MESSAGES.has(msg.type) || msg.type === "fill-tab" || msg.type === "contacts-tab") {
    // Si el service worker se reinició, primero se recuperan las pestañas donde se abrió el panel con el ícono.
    summonedReady.then(() => {
      if (!fromLauncher(sender)) return sendResponse(null);
      launcherMessage(msg, sender).then(sendResponse, (err) => {
        if (!(err instanceof UserError)) console.error(err);
        sendResponse({ error: err instanceof UserError ? err.message : "Algo salió mal. Recargá la página y probá de nuevo." });
      });
    });
    return true;
  }
  if (msg.type === "cv-for-tab" && sender.id === chrome.runtime.id && !sender.tab && typeof msg.tabId === "number") {
    // El popup muestra el CV que se adjunta en la pestaña abierta (el a medida, si Maru lo armó para ese aviso).
    chrome.tabs
      .get(msg.tabId)
      .then((tab) => panelContext(tab, null))
      .then((ctx) => sendResponse(cvInfo(ctx)), () => sendResponse(null));
    return true;
  }
  // Desde el menú; si Chrome no pudo abrirlo y quedó como página (0.8.4), con la pestaña del aviso en `tabId`.
  const fromMenu = sender.id === chrome.runtime.id && (!sender.tab || (sender.url || "").startsWith(chrome.runtime.getURL("popup.html")));
  if (msg.type === "contacts" && fromMenu) {
    const target = typeof msg.tabId === "number" ? chrome.tabs.get(msg.tabId).catch(() => undefined) : Promise.resolve(undefined);
    target.then(startContacts).then(sendResponse, (err) => {
      if (!(err instanceof UserError)) console.error(err);
      sendResponse({ error: err instanceof UserError ? err.message : "Algo salió mal. Recargá la página y probá de nuevo." });
    });
    return true;
  }
  if (msg.type === "contact-invited" && sender.id === chrome.runtime.id && sender.tab && /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(sender.tab.url || "")) {
    markInvited(msg.url || sender.tab.url);
    return;
  }
  if (msg.type === "contacts-search" && sender.id === chrome.runtime.id && (sender.url || "").startsWith(chrome.runtime.getURL("contactos.html")) && typeof msg.key === "string") {
    // La búsqueda corre acá y no en la página (0.8.2): Chrome frena las pestañas ocultas y la búsqueda tardaba 40 minutos.
    const modo = ["nuevo", "retomar", "fichas"].includes(msg.modo) ? msg.modo : "nuevo";
    const t = sender.tab || {};
    const run = self.MARU_BUSQUEDA.buscar(msg.key, modo, { windowId: t.windowId, index: t.index, tabId: t.id });
    run.then((r) => {
      if (r && r.ok) syncContacts(msg.key).catch(() => {});
    });
    sendResponse({ ok: true });
    return;
  }
  if (msg.type === "sync-contacts" && sender.id === chrome.runtime.id && (sender.url || "").startsWith(chrome.runtime.getURL("contactos.html")) && typeof msg.key === "string") {
    syncContacts(msg.key).then((ok) => sendResponse({ ok }));
    return true;
  }
  if (msg.type === "postulaciones") {
    // Sólo el puente que corre en el sitio de Maru puede escribir esto.
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : "");
    if (sender.id !== chrome.runtime.id || !MARU_ORIGINS.test(origin)) return;
    chrome.storage.local.set({ postulaciones: cleanPostulaciones(msg.list) });
    return;
  }
  if (msg.type === "open-contacts") {
    // «Contactar responsables» en el seguimiento: sólo desde el puente del sitio de Maru.
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : "");
    if (sender.id !== chrome.runtime.id || !MARU_ORIGINS.test(origin)) return;
    const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
    openContactsFor({ jobUrl: str(msg.jobUrl, 2000), title: str(msg.title, 300), company: str(msg.company, 200) }, sender.tab).then(sendResponse, () => sendResponse({ ok: false }));
    return true;
  }
  if (msg.type === "perfil") {
    // El CV que leyó Maru en el sitio. Sólo desde el puente del sitio de Maru y con forma de perfil.
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : "");
    if (sender.id !== chrome.runtime.id || !MARU_ORIGINS.test(origin)) return;
    const p = msg.profile;
    if (!p || typeof p !== "object" || !Array.isArray(p.experiencia) || JSON.stringify(p).length > 300000) return;
    chrome.storage.local.set({ siteProfile: p, siteProfileAt: typeof msg.savedAt === "number" ? msg.savedAt : Date.now() });
    return;
  }
  if (msg.type === "ats-permissions" && typeof msg.tabId === "number") {
    // El popup pregunta al abrirse qué dominios de ATS embebidos faltan autorizar en esta pestaña.
    missingAtsPermissions(msg.tabId).then(sendResponse, () => sendResponse([]));
    return true;
  }
  if (msg.type === "submitted" && sender.tab && sender.tab.id) {
    offerTracking(sender.tab.id);
    return;
  }
  if (msg.type === "track") {
    const tabId = sender.tab && sender.tab.id;
    (async () => {
      if (msg.page) return trackApplication(tabId, msg.page, msg);
      const k = `track:${tabId}`;
      const { [k]: pending } = await chrome.storage.session.get(k);
      if (!pending) return { ok: false };
      return trackApplication(tabId, pending.page, pending);
    })().then(sendResponse);
    return true;
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "fill") fillActiveTab();
});

// Para los tests de punta a punta.
self.fillActiveTab = fillActiveTab;
self.trackApplication = trackApplication;
self.contactsPayload = contactsPayload;
self.contactKey = contactKey;
self.findContactSet = findContactSet;
self.classifyFields = classifyFields;
self.panelState = panelState;
self.syncLauncher = syncLauncher;
