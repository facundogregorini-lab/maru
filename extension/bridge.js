// Corre sólo en el sitio de Maru. Pasa a la extensión las postulaciones que la persona armó en Maru
// (guardadas en este navegador), para usar el CV personalizado y la motivación al completar ese formulario,
// y el último CV que leyó Maru (para no pedirlo de nuevo en la extensión).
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
  window.addEventListener("maru:postulaciones", () => {
    push();
    pushProfile();
  });
  window.addEventListener("storage", (e) => {
    if (e.key === KEY) push();
    if (e.key === PERFIL) pushProfile();
  });
})();
