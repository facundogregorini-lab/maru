// Página «Tus datos para formularios» (0.8.0). Guarda `datos` (la forma completa) y `extras` (el texto que lee
// Maru al completar, sin las respuestas de igualdad de oportunidades) en chrome.storage.local, al escribir.
const D = self.MARU_DATOS;
const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, ...children) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") n.textContent = v;
    else if (v !== false && v != null) n.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children) if (c) n.append(c);
  return n;
};

let datos = D.emptyDatos();
let saveTimer = 0;

async function load() {
  const stored = await chrome.storage.local.get(["datos", "extras", "profile", "siteProfile"]);
  datos = stored.datos ? D.normalizeDatos(stored.datos) : D.fromExtras(stored.extras || "");
  renderCv(stored.profile || stored.siteProfile);
  renderAll();
  showSection();
}

function save() {
  clearTimeout(saveTimer);
  $("saved").textContent = "";
  saveTimer = setTimeout(async () => {
    // Se guarda una copia limpia: `datos` sigue siendo el mismo objeto que usan los botones de la página. Antes se
    // reemplazaba y las tarjetas de país quedaban apuntando al viejo: un clic andaba y el siguiente no (0.8.2).
    const limpio = D.normalizeDatos(datos);
    await chrome.storage.local.set({ datos: limpio, extras: D.toExtras(limpio) });
    $("saved").textContent = "✓ Guardado";
    renderStatus();
  }, 350);
}

/* ---------- Secciones ---------- */

const SECTIONS = ["cv", "trabajo", "preferencias", "eeo"];
function showSection() {
  const want = location.hash.slice(1);
  const current = SECTIONS.includes(want) ? want : "trabajo";
  for (const s of SECTIONS) {
    $(`sec-${s}`).hidden = s !== current;
    const link = document.querySelector(`nav a[data-sec="${s}"]`);
    if (s === current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", showSection);

function setStatus(id, text, kind) {
  $(id).textContent = text;
  $(id).className = `st-${kind}`;
}

function renderStatus() {
  const d = D.normalizeDatos(datos);
  setStatus("st-trabajo", Object.keys(d.paises).length ? "Completo" : "Falta", Object.keys(d.paises).length ? "ok" : "warn");
  const prefMissing = D.missing(d).filter((m) => m !== "tus países y permisos de trabajo").length;
  setStatus("st-preferencias", prefMissing ? `Falta${prefMissing > 1 ? "n" : ""} ${prefMissing}` : "Completo", prefMissing ? "warn" : "ok");
  setStatus("st-eeo", d.eeo.activo ? "Activado" : "Opcional", d.eeo.activo ? "ok" : "muted");
}

/* ---------- De tu CV ---------- */

function renderCv(profile) {
  $("cv-none").hidden = !!profile;
  $("cv-data").hidden = !profile;
  setStatus("st-cv", profile ? "Completo" : "Falta", profile ? "ok" : "warn");
  if (!profile) return;
  const exp = (profile.experiencia || [])[0];
  const edu = (profile.educacion || [])[0];
  const rows = [
    ["Nombre", profile.nombre],
    ["Email", profile.email],
    ["Teléfono", profile.telefono],
    ["Ciudad", profile.ubicacion],
    ["LinkedIn", profile.linkedin_url],
    ["Otros links", (profile.otros_links || []).join(" · ")],
    ["Experiencia actual", exp ? [exp.cargo, exp.empresa].filter(Boolean).join(" · ") : ""],
    ["Educación", edu ? [edu.titulo, edu.institucion].filter(Boolean).join(" · ") : ""],
  ];
  $("cv-data").replaceChildren(...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v || "No figura en tu CV" })]));
}

/* ---------- Autorización de trabajo ---------- */

function ynRow(label, value, onPick) {
  const buttons = [
    ["si", "Sí"],
    ["no", "No"],
  ].map(([v, t]) => {
    const b = el("button", { type: "button", "aria-pressed": String(value === v), text: t });
    b.addEventListener("click", () => onPick(value === v ? "" : v));
    return b;
  });
  return el("div", { class: "yn", role: "group", "aria-label": label }, el("span", { text: label }), el("span", { class: "yn-buttons" }, ...buttons));
}

function renderCountries() {
  const chips = D.COUNTRIES.map(([code, name]) => {
    const on = !!datos.paises[code];
    const b = el("button", { type: "button", class: "chip", "aria-pressed": String(on), text: on ? `${name} ✓` : name });
    b.addEventListener("click", () => {
      if (datos.paises[code]) delete datos.paises[code];
      else datos.paises[code] = { nombre: name, ciudadano: "", permiso: "", sponsor: "", situacion: "", mudarse: code !== "AR" };
      renderCountries();
      save();
    });
    return b;
  });
  $("countries").replaceChildren(...chips);

  const cards = Object.entries(datos.paises).map(([code, p]) => {
    const update = (k, v) => {
      if (datos.paises[code]) datos.paises[code][k] = v;
      renderCountries();
      save();
    };
    const sel = el("select", { "aria-label": `Situación en ${p.nombre}` }, el("option", { value: "", text: "Elegir" }), ...D.SITUACIONES.map((s) => el("option", { value: s, text: s })));
    sel.value = p.situacion || "";
    sel.addEventListener("change", () => update("situacion", sel.value));
    const move = el("input", { type: "checkbox" });
    move.checked = !!p.mudarse;
    move.addEventListener("change", () => update("mudarse", move.checked));
    return el(
      "div",
      { class: "card" },
      el("h3", { text: p.nombre }),
      ynRow("¿Sos ciudadano?", p.ciudadano, (v) => update("ciudadano", v)),
      ynRow("¿Tenés permiso para trabajar hoy?", p.permiso, (v) => update("permiso", v)),
      ynRow("¿Necesitás sponsorship de visa, ahora o más adelante?", p.sponsor, (v) => update("sponsor", v)),
      el("label", {}, "Situación", sel),
      el("label", { class: "check" }, move, `Me mudaría a ${p.nombre}`),
    );
  });
  $("country-cards").replaceChildren(...cards);
}

/* ---------- Preferencias ---------- */

function fillSelect(id, options, value) {
  const s = $(id);
  s.replaceChildren(el("option", { value: "", text: "—" }), ...options.map((o) => el("option", { value: o, text: o })));
  if (value && !options.includes(value)) s.append(el("option", { value, text: value }));
  s.value = value || "";
}

function bindText(id, get, set) {
  const input = $(id);
  input.value = get() || "";
  input.addEventListener("input", () => {
    set(input.value);
    save();
  });
}

function renderPreferences() {
  fillSelect("anual-moneda", D.MONEDAS, datos.salarioAnual.moneda);
  fillSelect("mensual-moneda", D.MONEDAS, datos.salarioMensual.moneda);
  $("anual-moneda").onchange = () => ((datos.salarioAnual.moneda = $("anual-moneda").value), save());
  $("mensual-moneda").onchange = () => ((datos.salarioMensual.moneda = $("mensual-moneda").value), save());
  bindText("anual-monto", () => datos.salarioAnual.monto, (v) => (datos.salarioAnual.monto = v));
  bindText("mensual-monto", () => datos.salarioMensual.monto, (v) => (datos.salarioMensual.monto = v));
  $("disponibilidad-list").replaceChildren(...D.DISPONIBILIDAD.map((o) => el("option", { value: o })));
  $("fuente-list").replaceChildren(...D.FUENTES.map((o) => el("option", { value: o })));
  bindText("disponibilidad", () => datos.disponibilidad, (v) => (datos.disponibilidad = v));
  bindText("fecha", () => datos.fechaInicio, (v) => (datos.fechaInicio = v));
  bindText("fuente", () => datos.fuente, (v) => (datos.fuente = v));
  bindText("otros", () => datos.otros, (v) => {
    datos.otros = v;
    $("otros-count").textContent = `${v.length} / 1000`;
  });
  $("otros-count").textContent = `${(datos.otros || "").length} / 1000`;
  renderModalidad();
}

function renderModalidad() {
  $("modalidad").replaceChildren(
    ...D.MODALIDADES.map(([v, t]) => {
      const on = datos.modalidad.includes(v);
      const b = el("button", { type: "button", class: "chip", "aria-pressed": String(on), text: on ? `${t} ✓` : t });
      b.addEventListener("click", () => {
        datos.modalidad = on ? datos.modalidad.filter((m) => m !== v) : [...datos.modalidad, v];
        renderModalidad();
        save();
      });
      return b;
    }),
  );
}

/* ---------- Igualdad de oportunidades ---------- */

function renderEeo() {
  const on = !!datos.eeo.activo;
  $("eeo-on").setAttribute("aria-checked", String(on));
  $("eeo-hint").textContent = on ? "Si lo apagás, Maru no las toca y te las deja a vos." : "Apagado: Maru no las toca y te las deja a vos.";
  $("eeo-list").classList.toggle("off", !on);
  $("eeo-list").replaceChildren(
    ...D.EEO.map((q) => {
      const s = el("select", {}, el("option", { value: "decline", text: "Prefiero no responder" }), ...q.values.map(([v, t]) => el("option", { value: v, text: t })));
      s.value = datos.eeo[q.key] || "decline";
      s.disabled = !on;
      s.addEventListener("change", () => {
        datos.eeo[q.key] = s.value;
        save();
      });
      return el("label", {}, el("span", { text: q.label }), s);
    }),
  );
}

$("eeo-on").addEventListener("click", () => {
  datos.eeo.activo = !datos.eeo.activo;
  renderEeo();
  save();
});

function renderAll() {
  renderCountries();
  renderPreferences();
  renderEeo();
  renderStatus();
}

load();
