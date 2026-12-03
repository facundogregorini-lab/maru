// Muestra el CV que se adjunta al completar (lo deja el panel de Maru en chrome.storage.session, sólo para esta vista).
(async () => {
  const msg = document.getElementById("msg");
  const { viewCv } = await chrome.storage.session.get("viewCv");
  if (!viewCv || !viewCv.base64) {
    msg.textContent = "No encontramos el CV. Volvé al aviso y tocá «Ver» de nuevo.";
    return;
  }
  const bytes = Uint8Array.from(atob(viewCv.base64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: viewCv.mime || "application/pdf" });
  const url = URL.createObjectURL(blob);
  document.title = `${viewCv.name || "Tu CV"} · Maru`;
  if ((viewCv.mime || "").includes("pdf")) {
    const frame = document.createElement("iframe");
    frame.src = url;
    frame.title = viewCv.name || "Tu CV";
    msg.replaceWith(frame);
  } else {
    // Word u otro formato: Chrome no lo muestra, se descarga.
    const a = document.createElement("a");
    a.href = url;
    a.download = viewCv.name || "CV";
    a.textContent = `Descargar ${viewCv.name || "tu CV"}`;
    msg.textContent = "";
    msg.appendChild(a);
  }
})();
