// Página de contactos de una vacante. La abre el popup o el botón de Maru en los portales, con la vacante ya leída.
// 1. Maru lee la vacante y arma qué buscar (/api/contactos/v2/plan, cuenta un uso del cupo).
// 2. Busca en el LinkedIn de la persona, en una pestaña aparte y con pausas: personas, posts y los perfiles de los
//    finalistas (linkedin.js). La preselección es sin IA (/api/contactos/v2/preseleccion).
// 3. Referidos internos (0.8.1): abre «contactos en común» de los 2 líderes y los 2 recruiters principales.
// 4. Maru arma el contexto y una ficha por persona con nota y mensaje (/api/contactos/v2/fichas), repartidas en tres
//    pestañas: quién decide, recruiting y referidos internos.
// 5. «Preparar invitación»: abre el perfil, toca «Conectar» y deja la nota. La persona aprieta «Enviar».

const DEFAULT_SERVER = "https://www.marucoach.com";
const LINKEDIN = "https://www.linkedin.com/*";
const NOTE_MAX = 200;
/**
 * Una búsqueda que quedó «buscando» más que esto se cortó (se cerró la página o se reinició Chrome). Desde la 0.6.0
 * una búsqueda abre hasta ~19 páginas con pausas: tarda unos 3 minutos.
 */
const STALE_MS = 10 * 60 * 1000;
const MSG_MIN = 400;
const MSG_MAX = 700;
const X = self.MARU_CONTACTOS;
const ESTADOS = {
  preparada: "Invitación preparada en LinkedIn: falta que toques «Enviar».",
  invitado: "Invitación enviada ✓. Cuando acepte, mandale el mensaje.",
  conectado: "Ya están conectados: mandale el mensaje.",
};
/** Aviso en el perfil de LinkedIn según lo que pudo hacer linkedin.js. */
const AVISOS = {
  nota_lista: "Maru dejó la nota en la invitación. Revisala y tocá «Enviar»: Maru no envía nada por vos.",
  limite_notas:
    "LinkedIn no deja agregar más notas este mes en cuentas gratis. Enviá la invitación sin nota y, cuando acepte, mandale el mensaje que te dejamos en Maru.",
  pendiente: "Ya le mandaste una invitación a esta persona: está pendiente.",
  conectado: "Ya están conectados. Tocá «Mensaje» y pegá el mensaje que te dejamos en Maru.",
  sin_boton: "No encontramos el botón «Conectar» en este perfil. Copiá la nota desde Maru y mandala a mano.",
  sin_dialogo: "LinkedIn no abrió la ventana de la invitación. Copiá la nota desde Maru y mandala a mano.",
  login: "Ingresá a LinkedIn en este Chrome y volvé a tocar «Preparar invitación» en Maru.",
};

const $ = (id) => document.getElementById(id);
const key = new URLSearchParams(location.search).get("key") || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class UserError extends Error {
  constructor(message, actions) {
    super(message);
    this.actions = actions || [];
  }
}

/* ---------- Datos guardados ---------- */

async function sets() {
  const { contactSets } = await chrome.storage.local.get("contactSets");
  return Array.isArray(contactSets) ? contactSets : [];
}
const getSet = async () => (await sets()).find((s) => s.key === key) || null;

/** Cambia el set de esta vacante (patch es un objeto o una función que recibe el set y devuelve el nuevo). */
async function update(patch) {
  const all = await sets();
  const i = all.findIndex((s) => s.key === key);
  if (i < 0) return null;
  all[i] = typeof patch === "function" ? patch(all[i]) : { ...all[i], ...patch };
  await chrome.storage.local.set({ contactSets: all });
  return all[i];
}
/** Los responsables quedan en el seguimiento de la cuenta (lo manda background.js; sin sesión no pasa nada). */
const syncTracker = () => chrome.runtime.sendMessage({ type: "sync-contacts", key }).catch(() => {});
async function updateContact(url, patch) {
  const set = await update((s) => ({ ...s, contactos: (s.contactos || []).map((c) => (c.url === url ? { ...c, ...patch } : c)) }));
  if (patch.estado) syncTracker();
  return set;
}

/* ---------- Maru ---------- */

async function server() {
  const { server: saved } = await chrome.storage.local.get("server");
  return (saved || DEFAULT_SERVER).replace(/\/+$/, "");
}

async function installId() {
  const { installId: saved } = await chrome.storage.local.get("installId");
  if (saved) return saved;
  const id = crypto.randomUUID();
  await chrome.storage.local.set({ installId: id });
  return id;
}

async function api(path, body) {
  const base = await server();
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/json",
        "X-Maru-Install": await installId(),
        "X-Maru-Version": chrome.runtime.getManifest().version,
        ...(chrome.runtime.getManifest().update_url ? { "X-Maru-Source": "store" } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    throw new UserError(`No pudimos conectar con Maru (${base}). Revisá tu conexión y probá de nuevo.`);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const upgrade = data.code === "PLAN_LIMIT" && data.upgradeUrl ? [{ label: "Ver planes", href: new URL(data.upgradeUrl, base).href }] : [];
    throw new UserError(data.error || "Algo falló del lado de Maru. Probá de nuevo.", upgrade);
  }
  return data;
}

/* ---------- Pestañas de LinkedIn ---------- */

/** Espera a que la pestaña termine de cargar (o 20 segundos). */
async function loaded(tabId, ms = 20000) {
  await sleep(600);
  for (let t = 0; t < ms; t += 400) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new UserError("Se cerró la pestaña de LinkedIn. Probá de nuevo.");
    if (tab.status === "complete" && !tab.pendingUrl) return tab;
    await sleep(400);
  }
  return chrome.tabs.get(tabId);
}

const onLoginWall = (url) => /linkedin\.com\/(login|authwall|checkpoint|uas\/login|signup)/.test(url || "");

/** Corre una función de linkedin.js en la pestaña, cuando terminó de cargar. */
async function inLinkedIn(tabId, name, args = []) {
  const tab = await loaded(tabId);
  if (onLoginWall(tab.url)) return { login: true };
  await chrome.scripting.executeScript({ target: { tabId }, files: ["linkedin.js"] });
  const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: (n, a) => window.__maruLinkedIn[n](...a), args: [name, args] });
  return (r && r.result) || { timeout: true };
}

const LOGIN_ERROR = "Ingresá a LinkedIn en este Chrome y tocá «Probar de nuevo».";
const COMPANY_ID_TOKEN = "EMPRESA_ID";
/** El id de una empresa en LinkedIn no cambia: se guarda un mes para no abrir su página en cada vacante. */
const COMPANY_ID_TTL = 30 * 24 * 60 * 60 * 1000;
const companyCacheKey = (empresa) => String(empresa || "").trim().toLowerCase();

async function cachedCompanyId(empresa) {
  const { companyIds } = await chrome.storage.local.get("companyIds");
  const hit = companyIds && companyIds[companyCacheKey(empresa)];
  return hit && /^\d+$/.test(hit.id) && Date.now() - (hit.at || 0) < COMPANY_ID_TTL ? hit.id : null;
}

async function saveCompanyId(empresa, id) {
  const { companyIds } = await chrome.storage.local.get("companyIds");
  const all = { ...(companyIds || {}), [companyCacheKey(empresa)]: { id, at: Date.now() } };
  // Como mucho 50 empresas, las más recientes.
  const recent = Object.entries(all).sort((a, b) => (b[1].at || 0) - (a[1].at || 0)).slice(0, 50);
  await chrome.storage.local.set({ companyIds: Object.fromEntries(recent) });
}

/** Pausa entre navegaciones, como la de una persona: sin ráfagas. */
const humanPause = () => sleep(2500 + Math.random() * 3000);

/**
 * Lo que Maru hace en el LinkedIn de la persona (0.6.0), en una sola pestaña en segundo plano y con pausas:
 * 1. Busca la empresa y saca su id (se guarda un mes), para filtrar todo por «Empresa actual».
 * 2. Búsquedas de personas: 1.er grado en la empresa, liderazgo, equipo, recruiting y, en puestos senior, recruiting
 *    de liderazgo. Sin el id, por palabras.
 * 3. Dos búsquedas de posts del último mes (la vacante, el equipo que contrata).
 * 4. Maru preselecciona sin IA (/api/contactos/v2/preseleccion) y abre como mucho 10 perfiles para leerlos completos.
 * 5. Contactos en común (0.8.1): de los 2 primeros líderes y los 2 primeros recruiters abiertos, la búsqueda de tus
 *    contactos que los conocen (como mucho 4 páginas más).
 * Si LinkedIn frena las búsquedas, deja de navegar y sigue con lo que ya leyó.
 */
async function searchLinkedIn(vacante, busquedas, postSearches, onStep) {
  const me = await chrome.tabs.getCurrent();
  const empresa = vacante.empresa;
  const stats = { navegaciones: 0, busquedasPersonas: 0, busquedasPosts: 0, perfiles: 0, busquedasComunes: 0, frenado: false };
  let tarjetas = [];
  const seen = new Set();
  let tab = null;
  const open = async (url) => {
    if (stats.navegaciones) await humanPause();
    stats.navegaciones++;
    tab = tab ? await chrome.tabs.update(tab.id, { url }) : await chrome.tabs.create({ url, active: false, ...(me ? { windowId: me.windowId, index: me.index + 1 } : {}) });
    return tab.id;
  };
  /** Abre la url y lee con linkedin.js. */
  const read = async (url, name, args) => {
    const tabId = await open(url);
    let result = await inLinkedIn(tabId, name, args);
    if (result.login) throw new UserError(LOGIN_ERROR);
    if (result.timeout) {
      // En segundo plano LinkedIn a veces no termina de dibujar: se muestra la pestaña un momento.
      await chrome.tabs.update(tabId, { active: true });
      result = await inLinkedIn(tabId, name, args);
      if (me) await chrome.tabs.update(me.id, { active: true });
      if (result.login) throw new UserError(LOGIN_ERROR);
    }
    if (result.limit) stats.frenado = true;
    return result;
  };
  let companyId = null;
  let perfiles = [];
  const posts = [];
  let abrir = [];
  /** url del perfil → link de sus contactos en común (lo lee readProfile). */
  const comunes = {};
  try {
    companyId = await cachedCompanyId(empresa);
    if (!companyId) {
      onStep(`Buscando a ${empresa} en LinkedIn…`);
      const found = await read(`https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(empresa)}`, "readCompanySearch", [empresa]);
      if (found.url && !stats.frenado) {
        const page = await read(found.url, "readCompanyId");
        if (page.id && /^\d+$/.test(page.id)) {
          companyId = page.id;
          await saveCompanyId(empresa, companyId);
        }
      }
    }
    const PASOS = {
      primer_grado: `Buscando tus contactos directos en ${empresa}…`,
      liderazgo: `Buscando a quienes lideran el área en ${empresa}…`,
      equipo: "Buscando al equipo de la vacante…",
      recruiting: "Buscando a quienes reclutan para el área…",
      recruiting_liderazgo: "Buscando recruiting de liderazgo…",
    };
    for (const b of busquedas) {
      if (stats.frenado) break;
      onStep(PASOS[b.tipo] || "Buscando en LinkedIn…");
      const url = companyId && b.urlEmpresa ? b.urlEmpresa.replace(COMPANY_ID_TOKEN, companyId) : b.url;
      stats.busquedasPersonas++;
      const cards = (await read(url, "readSearch")).cards || [];
      for (const c of cards) {
        if (seen.has(c.url)) continue;
        seen.add(c.url);
        tarjetas.push({ url: c.url, texto: c.texto, busqueda: b.tipo, ...(companyId ? { empresaActual: true } : {}) });
      }
    }
    for (const p of postSearches || []) {
      if (stats.frenado) break;
      onStep("Buscando posts recientes sobre la vacante y el equipo…");
      stats.busquedasPosts++;
      for (const post of (await read(p.url, "readPosts")).posts || []) {
        if (posts.length < 20 && !posts.some((x) => x.texto === post.texto)) posts.push(post);
      }
    }
    if (tarjetas.length) {
      onStep("Eligiendo qué perfiles mirar…");
      const pre = await api("/api/contactos/v2/preseleccion", { vacante, tarjetas: tarjetas.slice(0, 50) });
      abrir = pre.abrir || [];
      tarjetas.splice(0, tarjetas.length, ...(pre.validas || []).map(({ url, texto, busqueda, empresaActual, soloRrhh }) => ({ url, texto, busqueda, ...(empresaActual ? { empresaActual } : {}), ...(soloRrhh ? { soloRrhh } : {}) })));
    }
    for (const [i, url] of abrir.entries()) {
      if (stats.frenado) break;
      onStep(`Leyendo perfiles (${i + 1} de ${abrir.length})…`);
      const r = await read(url, "readProfile");
      stats.perfiles++;
      if (r.texto) perfiles.push({ url, texto: r.texto });
      if (r.comunesUrl) comunes[url] = r.comunesUrl;
    }
    for (const m of X.comunesASBuscar(tarjetas, comunes)) {
      if (stats.frenado) break;
      onStep(m.tipo === "contacto_lider" ? "Buscando contactos tuyos que conozcan a quien decide…" : "Buscando contactos tuyos que conozcan a recruiting…");
      stats.busquedasComunes++;
      const cards = (await read(m.url, "readSearch")).cards || [];
      tarjetas = X.sumarComunes(tarjetas, cards, m.tipo, m.de);
    }
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
  perfiles = perfiles.slice(0, 12);
  return { tarjetas: tarjetas.slice(0, 82), perfiles, posts, companyId, stats };
}

/** Link para que la persona siga buscando sola: quienes trabajan hoy en la empresa o, sin el id, la primera búsqueda. */
function searchLink(companyId, busquedas) {
  if (companyId) return `https://www.linkedin.com/search/results/people/?currentCompany=${encodeURIComponent(JSON.stringify([companyId]))}&origin=FACETED_SEARCH`;
  return (busquedas[0] && busquedas[0].url) || "https://www.linkedin.com/search/results/people/";
}

/* ---------- Buscar ---------- */

let searching = false;

async function search() {
  if (searching) return;
  searching = true;
  let set = await update({ estado: "buscando", paso: "Leyendo la vacante…", error: "", actions: [], started: Date.now() });
  render(set);
  try {
    if (!set) throw new UserError("No encontramos la vacante. Volvé al aviso, abrí Maru y tocá «Contactos de esta vacante».");
    if (!(await chrome.permissions.contains({ origins: [LINKEDIN] }))) {
      throw new UserError("Maru necesita permiso para LinkedIn. Volvé al aviso, abrí Maru, tocá «Contactos de esta vacante» y aceptá el permiso.");
    }
    const plan = await api("/api/contactos/v2/plan", { page: set.page, ...(set.postulacion ? { postulacion: set.postulacion } : {}) });
    const vacante = plan.vacante;
    set = await update({
      version: 2,
      vacante,
      empresa: vacante.empresa,
      puesto: vacante.puesto,
      quota: typeof plan.remaining === "number" ? { remaining: plan.remaining, limit: plan.limit } : null,
      paso: `Buscando en tu LinkedIn a quienes deciden en ${vacante.empresa}…`,
    });
    render(set);
    const busquedas = plan.busquedas || [];
    const { tarjetas, perfiles, posts, companyId, stats } = await searchLinkedIn(vacante, busquedas, plan.posts || [], async (paso) => render(await update({ paso })));
    const verEnLinkedIn = [{ label: "Ver la búsqueda en LinkedIn", href: searchLink(companyId, busquedas) }];
    if (!tarjetas.length) {
      throw new UserError(
        stats.frenado
          ? "LinkedIn frenó las búsquedas por hoy (límite de búsquedas de las cuentas gratis o actividad inusual). Probá de nuevo mañana."
          : `No encontramos en LinkedIn a nadie que trabaje hoy en ${vacante.empresa} con los cargos de quienes suelen decidir sobre esta vacante. Podés buscar a mano desde LinkedIn.`,
        verEnLinkedIn,
      );
    }
    render(await update({ paso: "Armando las fichas y las notas…" }));
    const { profile } = await chrome.storage.local.get("profile");
    const { siteProfile } = profile ? {} : await chrome.storage.local.get("siteProfile");
    const out = await api("/api/contactos/v2/fichas", {
      vacante,
      textoVacante: String(set.page.text || "").slice(0, 12000),
      ...(profile || siteProfile ? { profile: profile || siteProfile } : {}),
      tarjetas,
      perfiles,
      posts,
    });
    if (!out.contactos || !out.contactos.length) {
      const vistos = tarjetas.length === 1 ? "1 perfil" : `${tarjetas.length} perfiles`;
      throw new UserError(`Miramos ${vistos} de ${vacante.empresa} en LinkedIn, pero ninguno parece decidir ni reclutar para esta vacante. Podés revisarlos vos en LinkedIn.`, verEnLinkedIn);
    }
    await update({
      estado: "listo",
      paso: "",
      contexto: out.contexto || null,
      contactos: out.contactos.map((c) => ({ ...c, estado: "sugerido" })),
      stats,
      promptVersion: out.promptVersion || "",
      at: Date.now(),
    });
    syncTracker();
  } catch (err) {
    if (!(err instanceof UserError)) console.error(err);
    await update({ estado: "error", paso: "", error: err instanceof UserError ? err.message : "Algo salió mal. Probá de nuevo.", actions: (err && err.actions) || [] });
  } finally {
    searching = false;
  }
  render(await getSet());
}

/* ---------- Preparar la invitación ---------- */

async function prepare(url, button) {
  const set = await getSet();
  const c = set && (set.contactos || []).find((x) => x.url === url);
  if (!c) return;
  button.disabled = true;
  try {
    if (!(await chrome.permissions.contains({ origins: [LINKEDIN] }))) throw new UserError(AVISOS.login);
    const tab = await chrome.tabs.create({ url: c.url, active: true });
    const loadedTab = await loaded(tab.id);
    let estado;
    if (onLoginWall(loadedTab.url)) estado = "login";
    else {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js", "linkedin.js"] });
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: (n) => window.__maruLinkedIn.prepareInvite(n), args: [c.nota] });
      estado = (r && r.result && r.result.estado) || "sin_boton";
    }
    const ok = estado === "nota_lista" || estado === "limite_notas";
    await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: (m, o) => window.__maru && window.__maru.toast(m, o), args: [AVISOS[estado] || AVISOS.sin_boton, { sticky: ok, error: !ok && estado !== "pendiente" && estado !== "conectado" }] })
      .catch(() => {});
    const next = ok ? "preparada" : estado === "pendiente" ? "invitado" : estado === "conectado" ? "conectado" : null;
    if (next && c.estado !== "invitado") await updateContact(c.url, { estado: next });
  } catch (err) {
    if (!(err instanceof UserError)) console.error(err);
    showError(err instanceof UserError ? err.message : "No pudimos abrir LinkedIn. Probá de nuevo.");
  } finally {
    button.disabled = false;
  }
}

/* ---------- Pantalla ---------- */

function showError(message, actions = []) {
  $("error-text").textContent = message;
  const box = $("error-actions");
  box.replaceChildren();
  for (const a of actions) {
    const link = document.createElement("a");
    link.href = a.href;
    link.target = "_blank";
    link.rel = "noopener";
    link.textContent = a.label;
    box.append(link);
  }
  $("error").hidden = false;
}

async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    const label = button.textContent;
    button.textContent = "Copiado";
    setTimeout(() => (button.textContent = label), 1500);
  } catch {
    button.textContent = "No se pudo copiar";
  }
}

const saveTimers = new Map();
function saveLater(url, field, value) {
  clearTimeout(saveTimers.get(url + field));
  saveTimers.set(
    url + field,
    setTimeout(() => updateContact(url, { [field]: value }), 400),
  );
}

function countNote(item, text) {
  const count = item.querySelector(".count");
  count.textContent = `${text.length}/${NOTE_MAX}`;
  count.classList.toggle("over", text.length > NOTE_MAX);
}

function countMessage(item, text) {
  const count = item.querySelector(".msg-count");
  count.textContent = `${text.length} caracteres (ideal: ${MSG_MIN} a ${MSG_MAX})`;
  count.classList.toggle("over", text.length > MSG_MAX);
}

/** Variante del español si la persona elige ES a mano y Maru no la había calculado: por el país de la empresa. */
function varianteDeEmpresa(vacante) {
  const pais = String((vacante && vacante.pais_empresa) || "");
  if (/argentina|uruguay/i.test(pais)) return "voseo";
  if (/espa[nñ]a|spain/i.test(pais)) return "peninsular";
  return "tu";
}

function renderContact(c) {
  const item = $("item").content.firstElementChild.cloneNode(true);
  const name = item.querySelector(".name");
  name.textContent = c.nombre;
  name.href = c.url;
  item.querySelector(".cargo").textContent = c.cargo;
  item.querySelector(".meta").textContent = [c.sede, X.gradoLabel(c)].filter(Boolean).join(" · ");
  const rol = item.querySelector(".rol");
  rol.textContent = X.rolLabel(c);
  rol.classList.add(X.rolOf(c));
  const conf = item.querySelector(".confianza");
  conf.textContent = c.confianza ? `Confianza ${X.confianzaLabel(c).toLowerCase()}` : "";
  conf.hidden = !c.confianza;
  if (c.confianza) conf.classList.add(c.confianza);
  // Señales (0.6.0) o el motivo de las búsquedas guardadas por la 0.5.x.
  const senales = item.querySelector(".senales");
  senales.replaceChildren(...(c.senales && c.senales.length ? c.senales : c.motivo ? [c.motivo] : []).map((t) => Object.assign(document.createElement("li"), { textContent: t })));
  const field = (cls, text) => {
    const el = item.querySelector(cls);
    el.hidden = !text;
    el.querySelector("span").textContent = text || "";
  };
  field(".trayectoria", c.trayectoria);
  field(".vinculo", [c.vinculo, (c.contactos_en_comun || []).length ? `Contactos en común: ${c.contactos_en_comun.join(", ")}.` : ""].filter(Boolean).join(" "));
  field(".angulo", c.angulo);
  item.querySelector(".oficial").hidden = !c.solo_via_oficial;
  // Referidos internos (0.8.1): a quién te puede presentar este contacto, o qué contacto tuyo conoce a esta persona.
  const camino = item.querySelector(".camino");
  const names = (list) => list.map((p) => p.nombre).join(", ");
  if ((c.conoce || []).length) {
    camino.textContent = `Conoce a ${names(c.conoce)}: pedile que te presente.`;
    camino.hidden = false;
  } else if ((c.presentadores || []).length) {
    camino.append(Object.assign(document.createElement("strong"), { textContent: "Te puede presentar: " }), `${names(c.presentadores)} (tu contacto).`);
    const ver = Object.assign(document.createElement("button"), { type: "button", textContent: "Ver en Referidos" });
    ver.addEventListener("click", async () => {
      tab = "referidos";
      render(await getSet());
    });
    camino.append(ver);
    camino.hidden = false;
  }
  // A tus contactos (1.er grado) no se les manda invitación: el mensaje va directo.
  const contacto = c.grado === "1";
  for (const el of item.querySelectorAll("[data-invite]")) el.hidden = contacto;
  if (contacto) {
    item.querySelector(".msg").open = true;
    item.querySelector(".msg summary").textContent = "Mensaje";
  }
  const note = item.querySelector(".note textarea");
  note.value = c.nota;
  countNote(item, c.nota);
  note.addEventListener("input", () => {
    countNote(item, note.value);
    saveLater(c.url, "nota", note.value);
  });
  const message = item.querySelector(".message");
  message.value = c.mensaje;
  countMessage(item, c.mensaje);
  message.addEventListener("input", () => {
    countMessage(item, message.value);
    saveLater(c.url, "mensaje", message.value);
  });
  // Idioma de la nota y el mensaje (0.6.0): se elige por persona; cambiarlo los vuelve a escribir. No usa el cupo.
  const idioma = item.querySelector(".idioma");
  const select = idioma.querySelector("select");
  idioma.hidden = !c.idioma;
  select.value = c.idioma || "en";
  select.addEventListener("change", async () => {
    const elegido = select.value;
    const state = item.querySelector(".state");
    select.disabled = true;
    state.textContent = "Reescribiendo en otro idioma…";
    try {
      const actual = await getSet();
      const { profile } = await chrome.storage.local.get("profile");
      const { siteProfile } = profile ? {} : await chrome.storage.local.get("siteProfile");
      const out = await api("/api/contactos/v2/reescribir", {
        vacante: actual.vacante,
        ...(profile || siteProfile ? { profile: profile || siteProfile } : {}),
        idioma: elegido,
        ...(elegido === "es" ? { variante: c.variante || varianteDeEmpresa(actual.vacante) } : {}),
        contacto: {
          nombre: c.nombre,
          cargo: c.cargo || "",
          sede: c.sede || "",
          rol: X.rolOf(c),
          trayectoria: c.trayectoria || "",
          vinculo: c.vinculo || "",
          contactos_en_comun: c.contactos_en_comun || [],
          solo_via_oficial: !!c.solo_via_oficial,
          angulo: c.angulo || "",
          conoce: (c.conoce || []).map((p) => p.nombre).slice(0, 4),
        },
      });
      Object.assign(c, { idioma: out.idioma, variante: out.variante, pitch: out.pitch, cuerpo: out.cuerpo, nota: out.nota, mensaje: out.mensaje });
      await updateContact(c.url, { idioma: c.idioma, variante: c.variante, pitch: c.pitch, cuerpo: c.cuerpo, nota: c.nota, mensaje: c.mensaje });
      note.value = c.nota;
      message.value = c.mensaje;
      countNote(item, c.nota);
      countMessage(item, c.mensaje);
      state.textContent = ESTADOS[c.estado] || "";
    } catch (err) {
      select.value = c.idioma || "en";
      state.textContent = err instanceof UserError ? err.message : "No pudimos reescribir la nota. Probá de nuevo.";
    } finally {
      select.disabled = false;
    }
  });
  item.querySelector(".copy-note").addEventListener("click", (e) => copy(note.value, e.currentTarget));
  item.querySelector(".copy-message").addEventListener("click", (e) => copy(message.value, e.currentTarget));
  const prep = item.querySelector(".prepare");
  const soloAbrir = contacto || c.estado === "invitado" || c.estado === "conectado";
  if (soloAbrir) prep.textContent = contacto ? "Abrir perfil para mandarle el mensaje" : "Abrir perfil en LinkedIn";
  prep.addEventListener("click", async (e) => {
    const button = e.currentTarget;
    // Lo que la persona acaba de escribir en la nota se guarda antes de abrir LinkedIn.
    clearTimeout(saveTimers.get(c.url + "nota"));
    await updateContact(c.url, { nota: note.value });
    if (soloAbrir) return chrome.tabs.create({ url: c.url });
    return prepare(c.url, button);
  });
  item.querySelector(".state").textContent = ESTADOS[c.estado] || "";
  return item;
}

function renderContexto(ctx) {
  const box = $("contexto");
  const items = [
    ["Antigüedad y competencia", ctx && ctx.antiguedad],
    ["Posts del equipo", ctx && ctx.posts],
    ["Caminos para que te presenten", ctx && ctx.caminos],
    ["Orden para usar tus 5 notas del mes", ctx && ctx.orden_notas],
  ].filter(([, v]) => v);
  box.hidden = !items.length;
  $("contexto-list").replaceChildren(
    ...items.flatMap(([k, v]) => [Object.assign(document.createElement("dt"), { textContent: k }), Object.assign(document.createElement("dd"), { textContent: v })]),
  );
}

function statsLine(stats) {
  if (!stats) return "";
  const partes = [
    `${stats.busquedasPersonas} ${stats.busquedasPersonas === 1 ? "búsqueda" : "búsquedas"} de personas`,
    stats.busquedasPosts ? `${stats.busquedasPosts} de posts` : "",
    stats.perfiles ? `${stats.perfiles} ${stats.perfiles === 1 ? "perfil abierto" : "perfiles abiertos"}` : "",
    stats.busquedasComunes ? `${stats.busquedasComunes} de contactos en común` : "",
  ].filter(Boolean);
  const frenado = stats.frenado ? " LinkedIn frenó las búsquedas antes de terminar: la lista puede estar incompleta." : "";
  return `En tu LinkedIn: ${partes.join(", ")} (${stats.navegaciones} páginas en total).${frenado}`;
}

/** Pestaña abierta (0.8.1). */
let tab = "decide";

const INTROS = {
  decide: "Quienes lideran el área y probablemente decidan. Si algún contacto tuyo los conoce, Maru lo marca: que te presenten funciona mejor que una invitación en frío.",
  recruiting: "Quienes llevan la búsqueda desde recruiting.",
  referidos: "Alguien de adentro que te recomiende. Maru buscó en este orden: tus contactos que conocen a quien decide, los que conocen a recruiting, los que trabajan en la empresa y, por último, gente del equipo a la que podés pedirle un referido.",
};

function renderTabs(contactos) {
  const tabs = X.PESTANAS.map((p) => {
    const n = contactos.filter((c) => X.pestanaOf(c) === p.id).length;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "tab";
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(p.id === tab));
    b.append(p.label, Object.assign(document.createElement("span"), { className: "n", textContent: String(n) }));
    b.addEventListener("click", async () => {
      tab = p.id;
      render(await getSet());
    });
    return b;
  });
  $("tabs").replaceChildren(...tabs);
  const p = X.PESTANAS.find((x) => x.id === tab);
  const parts = [Object.assign(document.createElement("p"), { className: "intro small", textContent: INTROS[p.id] })];
  for (const g of p.grupos) {
    const lista = contactos.filter((c) => X.grupoOf(c) === g);
    const box = document.createElement("section");
    box.className = "grupo";
    if (p.grupos.length > 1) box.append(Object.assign(document.createElement("h3"), { textContent: X.GRUPOS[g].titulo }));
    if (lista.length) {
      const ol = document.createElement("ol");
      ol.className = "list";
      ol.append(...lista.map(renderContact));
      box.append(ol);
    } else box.append(Object.assign(document.createElement("p"), { className: "vacio", textContent: X.GRUPOS[g].vacio }));
    parts.push(box);
  }
  $("panel").replaceChildren(...parts);
}

function render(set) {
  $("empty").hidden = !!set;
  $("progress").hidden = true;
  $("error").hidden = true;
  $("results").hidden = true;
  if (!set) return;
  const empresa = set.empresa || (set.postulacion && set.postulacion.empresa) || "";
  const puesto = set.puesto || (set.postulacion && set.postulacion.puesto) || set.page.title;
  $("title").textContent = empresa ? `Contactos en ${empresa}` : "Contactos de la vacante";
  $("subtitle").textContent = puesto || "";
  document.title = `${empresa || "Contactos"} · Maru`;
  if (set.estado === "buscando" || set.estado === "nuevo") {
    $("step").textContent = set.paso || "Empezando…";
    $("progress").hidden = false;
    return;
  }
  if (set.estado === "error") {
    showError(set.error || "Algo salió mal.", set.actions || []);
    const retry = document.createElement("button");
    retry.className = "ghost";
    retry.textContent = "Probar de nuevo";
    retry.addEventListener("click", search);
    $("error-actions").append(retry);
    return;
  }
  renderContexto(set.contexto);
  renderTabs(set.contactos || []);
  $("stats").textContent = statsLine(set.stats);
  $("stats").hidden = !set.stats;
  const q = set.quota;
  $("quota").textContent = q ? (q.remaining === 1 ? "Te queda 1 búsqueda de contactos hoy." : `Te quedan ${q.remaining} búsquedas de contactos hoy.`) : "";
  $("quota").hidden = !q;
  $("results").hidden = false;
}

$("copy-all").addEventListener("click", async (e) => {
  const set = await getSet();
  if (set) copy(X.toMarkdown(set), e.currentTarget);
});

$("export-json").addEventListener("click", async () => {
  const set = await getSet();
  if (!set) return;
  const blob = new Blob([X.toJson(set)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `contactos-${String(set.empresa || "vacante").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

$("again").addEventListener("click", search);

// Cambios desde otra parte (por ejemplo, la persona envió una invitación en LinkedIn). No se redibuja mientras escribe.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes.contactSets || searching) return;
  if (document.activeElement && document.activeElement.tagName === "TEXTAREA") return;
  getSet().then(render);
});

(async () => {
  const set = await getSet();
  if (set && set.estado === "nuevo") return search();
  if (set && set.estado === "buscando" && Date.now() - (set.started || 0) > STALE_MS) {
    await update({ estado: "error", error: "La búsqueda se cortó antes de terminar." });
    return render(await getSet());
  }
  render(set);
})();
