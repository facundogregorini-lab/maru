// Página de contactos de una vacante. La abre el popup o el botón de Maru en los portales, con la vacante ya leída.
// 1. Maru lee la vacante y arma qué buscar (/api/contactos/v2/plan, cuenta un uso del cupo).
// 2. Busca en el LinkedIn de la persona, en una pestaña aparte y con pausas: personas, posts y los perfiles de los
//    finalistas (linkedin.js). La preselección es sin IA (/api/contactos/v2/preseleccion).
// 3. Referidos internos (0.8.1): abre «contactos en común» de los 2 líderes y los 2 recruiters principales.
// 4. Maru arma el contexto y una ficha por persona con nota y mensaje (/api/contactos/v2/fichas), repartidas en tres
//    pestañas: quién decide, recruiting y referidos internos.
// 5. «Preparar invitación»: abre el perfil, toca «Conectar» y deja la nota. La persona aprieta «Enviar».
// Desde la 0.8.2 los pasos 1 a 4 corren en background.js (contactos-busqueda.js) y esta página muestra el avance, que
// queda guardado paso a paso: si algo se corta, «Retomar» sigue desde ahí sin usar el cupo.
// 0.8.6: arriba, los requisitos del aviso que la persona no cumple según «Tus datos para formularios» (ITAR,
// ciudadanía, visa); en cada ficha, por qué Maru la recomienda y si no se pudo verificar.

const NOTE_MAX = 200;
const MSG_MIN = 400;
const MSG_MAX = 700;
const X = self.MARU_CONTACTOS;
const B = self.MARU_BUSQUEDA;
const { UserError, loaded, onLoginWall, LINKEDIN, api } = B;
const ESTADOS = {
  preparada: "Invitación preparada en LinkedIn: falta que toques «Enviar».",
  invitado: "Invitación enviada ✓. Cuando acepte, mandale el mensaje y marcá «Mensaje enviado».",
  conectado: "Ya están conectados: mandale el mensaje y marcá «Mensaje enviado».",
  mensaje: "Mensaje enviado ✓.",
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

/* ---------- Datos guardados ---------- */

const getSet = () => B.getSet(key);
const update = (patch) => B.updateSet(key, patch);
/** Los responsables quedan en el seguimiento de la cuenta (lo manda background.js; sin sesión no pasa nada). */
const syncTracker = () => chrome.runtime.sendMessage({ type: "sync-contacts", key }).catch(() => {});
async function updateContact(url, patch) {
  const set = await update((s) => ({ ...s, contactos: (s.contactos || []).map((c) => (c.url === url ? { ...c, ...patch } : c)) }));
  if (patch.estado) syncTracker();
  return set;
}

/* ---------- Buscar (0.8.2: corre en background.js, la página sólo muestra el avance) ---------- */

/** «nuevo» usa una búsqueda del cupo; «retomar» y «fichas» siguen desde lo guardado. */
async function search(modo = "nuevo") {
  if (modo === "nuevo") await update({ estado: "buscando", fase: "vacante", paso: "Empezando…", pct: 1, error: "", started: Date.now(), latido: Date.now() });
  else if (modo === "fichas") await update((s) => (s.estado === "listo" ? { ...s, fichasEstado: "armando" } : { ...s, estado: "buscando", fase: "fichas", latido: Date.now() }));
  else await update({ estado: "buscando", error: "", latido: Date.now() });
  render(await getSet());
  await chrome.runtime.sendMessage({ type: "contacts-search", key, modo }).catch(() => {});
}

/** Una búsqueda «buscando» sin latido hace un rato se cortó (se reinició Chrome o se apagó la extensión). */
const cortada = (set) => set.estado === "buscando" && Date.now() - (set.latido || set.started || 0) > B.CORTADA_MS;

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

function showError(message, actions = [], detalle = "") {
  $("error-text").textContent = message;
  $("error-detail").textContent = detalle ? `Detalle: ${detalle}` : "";
  $("error-detail").hidden = !detalle;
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
  item.querySelector(".sin-verificar").hidden = c.verificado !== false;
  const porque = item.querySelector(".porque");
  porque.hidden = !c.porque;
  porque.querySelector("span").textContent = c.porque || "";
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
  // El botón principal según la etapa (0.8.2): preparar la invitación, mandar el mensaje o, ya enviado, abrir el perfil.
  const etapa = X.etapaOf(c);
  const toca = etapa === "enviada" || (contacto && etapa === "pendiente") ? "mensaje" : etapa === "pendiente" ? "invitar" : "abrir";
  const prep = item.querySelector(".prepare");
  if (toca === "mensaje") {
    prep.textContent = "Copiar mensaje y abrir su perfil";
    item.querySelector(".msg").open = true;
  } else if (toca === "abrir") {
    prep.textContent = "Abrir perfil en LinkedIn";
    prep.className = "ghost prepare";
  }
  prep.addEventListener("click", async (e) => {
    const button = e.currentTarget;
    // Lo que la persona acaba de escribir se guarda antes de abrir LinkedIn.
    clearTimeout(saveTimers.get(c.url + "nota"));
    clearTimeout(saveTimers.get(c.url + "mensaje"));
    await updateContact(c.url, { nota: note.value, mensaje: message.value });
    if (toca === "invitar") return prepare(c.url, button);
    if (toca === "mensaje") await copy(message.value, button);
    return chrome.tabs.create({ url: c.url });
  });
  item.querySelector(".state").textContent = etapa === "descartado" ? "" : ESTADOS[c.estado] || "";
  renderEmbudo(item, c);
  return item;
}

/** El embudo de un contacto: etapas para tocar, «Descartar» con motivo y, si está descartado, «Recuperar». */
function renderEmbudo(item, c) {
  const etapa = X.etapaOf(c);
  const pasos = X.embudoOf(c);
  const actual = pasos.findIndex((p) => p.id === etapa);
  const descartado = etapa === "descartado";
  item.classList.toggle("descartado", descartado);
  item.querySelector(".pie").hidden = descartado;
  item.querySelector(".embudo").replaceChildren(
    ...pasos.map((p, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = p.label;
      b.setAttribute("aria-pressed", String(i === actual));
      if (i < actual) b.classList.add("hecho");
      b.addEventListener("click", () => {
        if (i !== actual) updateContact(c.url, { estado: X.ESTADO_DE_ETAPA[p.id] });
      });
      return b;
    }),
  );
  const motivos = item.querySelector(".motivos");
  item.querySelector(".descartar").addEventListener("click", () => {
    motivos.hidden = !motivos.hidden;
  });
  motivos.querySelector(".row").replaceChildren(
    ...X.MOTIVOS.map((m) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = m;
      b.addEventListener("click", () => updateContact(c.url, { estado: "descartado", descarte: { motivo: m, antes: c.estado || "sugerido", at: Date.now() } }));
      return b;
    }),
  );
  const descarte = item.querySelector(".descarte");
  descarte.hidden = !descartado;
  if (descartado) {
    descarte.querySelector("span").textContent = `Descartado: ${(c.descarte && c.descarte.motivo) || "sin motivo"}.`;
    descarte.querySelector(".recuperar").addEventListener("click", () => updateContact(c.url, { estado: (c.descarte && c.descarte.antes) || "sugerido", descarte: null }));
  }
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

/** Etapa del embudo para filtrar la lista (0.8.2), o null para ver todos. */
let filtro = null;

const TOTALES = [
  { id: "pendiente", label: "Por contactar" },
  { id: "enviada", label: "Invitación enviada" },
  { id: "mensaje", label: "Mensaje enviado" },
  { id: "descartado", label: "Descartados" },
];

function renderTotales(todos) {
  const n = X.totales(todos);
  $("totales").replaceChildren(
    ...TOTALES.filter((t) => t.id !== "descartado" || n.descartado).map((t) => {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("aria-pressed", String(filtro === t.id));
      b.append(t.label, Object.assign(document.createElement("strong"), { textContent: String(n[t.id]) }));
      b.addEventListener("click", async () => {
        if (t.id === "descartado") {
          filtro = null;
          $("descartados").open = true;
          $("descartados").scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        filtro = filtro === t.id ? null : t.id;
        render(await getSet());
      });
      return b;
    }),
  );
}

function renderDescartados(todos) {
  const lista = todos.filter((c) => X.etapaOf(c) === "descartado");
  const box = $("descartados");
  box.hidden = !lista.length;
  box.querySelector("summary").textContent = `Descartados (${lista.length})`;
  box.querySelector("ol").replaceChildren(...lista.map(renderContact));
}

function renderTabs(todos) {
  renderTotales(todos);
  renderDescartados(todos);
  const contactos = todos.filter((c) => X.etapaOf(c) !== "descartado" && (!filtro || X.etapaOf(c) === filtro));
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
    } else box.append(Object.assign(document.createElement("p"), { className: "vacio", textContent: filtro ? "Nadie en esta etapa." : X.GRUPOS[g].vacio }));
    parts.push(box);
  }
  $("panel").replaceChildren(...parts);
}

const RETRY = {
  retomar: "Retomar desde donde quedó",
  fichas: "Reintentar el armado de las fichas",
  nuevo: "Probar de nuevo",
};

/** Botones del error según dónde se cortó. Retomar y reintentar no usan el cupo. */
function retryButtons(reintento) {
  const box = $("error-actions");
  if (reintento && RETRY[reintento]) {
    const b = document.createElement("button");
    b.className = "primary";
    b.textContent = RETRY[reintento];
    b.addEventListener("click", () => search(reintento));
    box.append(b);
  }
  if (reintento !== "nuevo") {
    const again = document.createElement("button");
    again.className = "ghost";
    again.textContent = "Empezar de cero (usa una búsqueda)";
    again.addEventListener("click", () => search("nuevo"));
    box.append(again);
  }
}

const fmtTiempo = (ms) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Lista de fases con la actual marcada, barra y tiempo. */
function renderProgress(set) {
  const actual = B.FASES.findIndex((f) => f.id === set.fase);
  $("fases").replaceChildren(
    ...B.FASES.map((f, i) => {
      const li = document.createElement("li");
      li.className = i < actual ? "hecho" : i === actual ? "ahora" : "";
      li.textContent = f.label;
      return li;
    }),
  );
  $("bar").style.width = `${Math.max(2, Math.min(100, set.pct || 0))}%`;
  $("step").textContent = set.paso || "Empezando…";
  $("elapsed").textContent = set.started ? `Lleva ${fmtTiempo(Date.now() - set.started)}. Suele tardar entre 3 y 5 minutos.` : "";
  $("progress").hidden = false;
}

/** Con resultados: si una de las dos partes de las fichas no se pudo armar. */
function renderFichasFaltan(set) {
  const box = $("faltan");
  const faltan = set.fichasFaltan || [];
  box.hidden = !faltan.length;
  if (!faltan.length) return;
  const nombres = faltan.map((p) => (p === "decide" ? "quién decide y recruiting" : "referidos internos")).join(" y ");
  const armando = set.fichasEstado === "armando";
  $("faltan-text").textContent = armando ? `Armando las fichas de ${nombres}…` : `No pudimos armar las fichas de ${nombres}.${set.detalle ? ` Detalle: ${set.detalle}` : ""}`;
  const b = $("faltan-retry");
  b.hidden = armando;
  b.onclick = () => search("fichas");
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
  renderBloqueos(set);
  if (set.estado === "buscando" && cortada(set)) {
    showError("La búsqueda se frenó antes de terminar (se cerró Chrome o se reinició la extensión). Lo que ya se leyó quedó guardado.", []);
    retryButtons(set.progreso && set.progreso.plan ? (set.progreso.listoLinkedIn ? "fichas" : "retomar") : "nuevo");
    return;
  }
  if (set.estado === "buscando" || set.estado === "nuevo") {
    renderProgress(set);
    return;
  }
  if (set.estado === "error") {
    showError(set.error || "Algo salió mal.", set.actions || [], set.detalle);
    retryButtons(set.reintento);
    return;
  }
  renderFichasFaltan(set);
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

$("again").addEventListener("click", () => search("nuevo"));
$("bloqueos-datos").addEventListener("click", () => chrome.runtime.sendMessage({ type: "open-datos", section: "trabajo" }).catch(() => {}));

/** «Tus datos para formularios» (países y permisos), para avisar los requisitos que dejan afuera. */
let datos = null;
const loadDatos = async () => {
  datos = (await chrome.storage.local.get("datos")).datos || null;
};

/** Requisitos del aviso que no cumplís (o que no se pueden saber sin tus datos), arriba de todo. */
function renderBloqueos(set) {
  const lista = set && set.vacante ? X.bloqueosDe(set.vacante, datos) : [];
  $("bloqueos").hidden = !lista.length;
  $("bloqueos-list").replaceChildren(
    ...lista.map((b) => {
      const li = document.createElement("li");
      li.textContent = b.texto;
      if (b.cita) li.append(Object.assign(document.createElement("span"), { className: "cita", textContent: `Dice el aviso: «${b.cita}»` }));
      return li;
    }),
  );
}

// El avance de la búsqueda y los cambios desde otra parte (por ejemplo, la persona envió una invitación en LinkedIn).
// Con resultados, no se redibuja mientras escribe.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.datos) {
    datos = changes.datos.newValue || null;
    getSet().then((set) => set && renderBloqueos(set));
  }
  if (area !== "local" || !changes.contactSets) return;
  getSet().then((set) => {
    if (set && set.estado === "listo" && document.activeElement && document.activeElement.tagName === "TEXTAREA") return;
    render(set);
  });
});

// Si la búsqueda se frena, el aviso aparece aunque no cambie nada guardado.
setInterval(async () => {
  const set = await getSet();
  if (set && set.estado === "buscando") render(set);
}, 15000);

(async () => {
  await loadDatos();
  const set = await getSet();
  if (set && set.estado === "nuevo") return search("nuevo");
  render(set);
})();
