// Etiquetas y exportación de «Contactos de la vacante» (0.6.0). Sin acceso a Chrome: lo usa contactos.js y lo prueban
// los tests. «Copiar todo» arma un texto en markdown con el contexto, las fichas, las notas y los mensajes.
(function (root) {
  const ROLES = {
    puede_referirte: "Puede referirte",
    lider_area: "Líder del área",
    jefe_directo: "Probable jefe directo",
    equipo: "Equipo",
    recruiting: "Recruiting",
    recruiting_liderazgo: "Recruiting de liderazgo",
  };
  /** Las búsquedas guardadas por la 0.5.x tenían otro tipo de contacto. */
  const OLD_TYPES = { hiring_manager: "jefe_directo", recruiter: "recruiting", people: "recruiting" };
  const CONFIANZA = { alta: "Alta", media: "Media", baja: "Baja" };
  const GRADO = { 1: "1.er grado", 2: "2.º grado", 3: "3.er grado", fuera: "Fuera de tu red" };

  const rolOf = (c) => c.rol || OLD_TYPES[c.tipo] || "equipo";
  const rolLabel = (c) => ROLES[rolOf(c)] || "";
  const gradoLabel = (c) => GRADO[c.grado] || "";
  const confianzaLabel = (c) => CONFIANZA[c.confianza] || "";
  const one = (s) => String(s || "").replace(/\s+/g, " ").trim();

  function fichaMarkdown(c, i) {
    const head = [rolLabel(c), confianzaLabel(c) && `confianza ${confianzaLabel(c).toLowerCase()}`, gradoLabel(c)].filter(Boolean).join(" · ");
    const lines = [`### ${i + 1}. ${one(c.nombre)}: ${one(c.cargo)}`, head, [one(c.sede), c.url].filter(Boolean).join(" · ")];
    const senales = (c.senales || []).map(one).filter(Boolean);
    if (senales.length) lines.push(`Señales: ${senales.join("; ")}`);
    else if (c.motivo) lines.push(`Por qué: ${one(c.motivo)}`);
    if (c.trayectoria) lines.push(`Trayectoria: ${one(c.trayectoria)}`);
    if (c.vinculo) lines.push(`Vínculo con vos: ${one(c.vinculo)}`);
    if ((c.contactos_en_comun || []).length) lines.push(`Contactos en común: ${c.contactos_en_comun.map(one).join(", ")}`);
    if (c.angulo) lines.push(`Ángulo: ${one(c.angulo)}`);
    const idioma = c.idioma ? ` · ${String(c.idioma).toUpperCase()}` : "";
    lines.push("", `Nota de invitación (${String(c.nota || "").length} caracteres${idioma}):`, String(c.nota || "").trim(), "", "Mensaje para cuando acepte:", String(c.mensaje || "").trim());
    return lines.filter((l, idx) => l !== "" || idx > 2).join("\n");
  }

  /** Todo en texto plano con formato markdown: contexto, recomendados y alternativos. */
  function toMarkdown(set) {
    const contactos = set.contactos || [];
    const recomendados = contactos.filter((c) => c.recomendado !== false);
    const alternativos = contactos.filter((c) => c.recomendado === false);
    const ctx = set.contexto || {};
    const out = [`# Contactos para ${one(set.puesto)}${set.empresa ? ` en ${one(set.empresa)}` : ""}`];
    if (set.page && set.page.url) out.push(set.page.url);
    const contexto = [
      ["Antigüedad y competencia", ctx.antiguedad],
      ["Posts del equipo", ctx.posts],
      ["Caminos para que te presenten", ctx.caminos],
      ["Orden para usar las 5 notas del mes", ctx.orden_notas],
    ].filter(([, v]) => one(v));
    if (contexto.length) out.push("", "## Contexto de la búsqueda", ...contexto.map(([k, v]) => `- **${k}:** ${one(v)}`));
    if (recomendados.length) out.push("", "## Recomendados", ...recomendados.map((c, i) => `\n${fichaMarkdown(c, i)}`));
    if (alternativos.length) out.push("", "## Alternativos", ...alternativos.map((c, i) => `\n${fichaMarkdown(c, recomendados.length + i)}`));
    out.push("", "Maru no envía nada por vos: revisá cada nota antes de mandarla.");
    return out.join("\n");
  }

  /** Lo mismo en JSON, sin el texto completo de la vacante. */
  function toJson(set) {
    const { page, contexto, contactos, empresa, puesto, vacante, stats, promptVersion, at } = set;
    return JSON.stringify(
      {
        empresa,
        puesto,
        vacante: page ? page.url : "",
        leida: vacante || null,
        contexto: contexto || null,
        contactos: (contactos || []).map(({ estado, ...c }) => ({ ...c, rolLabel: rolLabel(c), estado })),
        linkedin: stats || null,
        promptVersion: promptVersion || "",
        fecha: at ? new Date(at).toISOString() : "",
      },
      null,
      2,
    );
  }

  root.MARU_CONTACTOS = { ROLES, rolOf, rolLabel, gradoLabel, confianzaLabel, toMarkdown, toJson };
})(typeof self !== "undefined" ? self : globalThis);
