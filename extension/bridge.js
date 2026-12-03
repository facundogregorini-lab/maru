// Corre sólo en el sitio de Maru. Pasa a la extensión las postulaciones que la persona armó en Maru
// (guardadas en este navegador), para usar el CV personalizado y la motivación al completar ese formulario,
// y el último CV que leyó Maru (para no pedirlo de nuevo en la extensión).
// Desde la 0.7.1, «Contactar responsables» en el seguimiento abre los contactos que la extensión ya buscó.
// No lee nada más del sitio y no manda nada a ningún servidor.
(() => {
  const KEY = "maru:postulaciones:v1";
  function push() {
    let list = [];
    try {
      list = JSON.parse(localStorage.getItem(KEY) || "[]");
    } catch {
      list = [];
    }
    chrome.runtime.sendMessage({ type: "postulaciones", list: Array.isArray(list) ? list : [] }).catch(() => {});
  }
  // El CV que ya leyó Maru en el sitio (Postulación personalizada, Match, CV…): la extensión lo usa si no tiene uno propio.
  const PERFIL = "maru:perfil:v1";
  function pushProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(PERFIL) || "null");
      if (saved && saved.profile && Array.isArray(saved.profile.experiencia)) chrome.runtime.sendMessage({ type: "perfil", profile: saved.profile, savedAt: saved.savedAt || 0 }).catch(() => {});
    } catch {
      // sin perfil guardado en el sitio
    }
  }
  push();
  pushProfile();

  // Para que el seguimiento sepa que la extensión está en este navegador (y cuál).
  document.documentElement.dataset.maruExtension = chrome.runtime.getManifest().version;

  // «Contactar responsables» en el seguimiento: si la extensión ya buscó contactos para esa vacante, abre esa página.
  // Sólo pasa el link, la empresa y el puesto de la tarjeta; la respuesta dice si había contactos para abrir.
  window.addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== window || e.origin !== location.origin || !d || d.source !== "maru-site" || d.type !== "open-contacts") return;
    const str = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");
    const reply = (ok) => window.postMessage({ source: "maru-extension", type: "open-contacts-result", id: str(d.id, 64), ok: !!ok }, location.origin);
    chrome.runtime
      .sendMessage({ type: "open-contacts", jobUrl: str(d.jobUrl, 2000), title: str(d.title, 300), company: str(d.company, 200) })
      .then((res) => reply(res && res.ok), () => reply(false));
  });
  window.addEventListener("maru:postulaciones", () => {
    push();
    pushProfile();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) push();
    if (e.key === PERFIL) pushProfile();
  });
})();
