// Etiquetas y exportación de «Contactos de la vacante» (0.6.0). Sin acceso a Chrome: lo usa contactos.js y lo prueban
// los tests. «Copiar todo» arma un texto en markdown con el contexto, las fichas, las notas y los mensajes.
// 0.8.1: tres pestañas (quién decide, recruiting y referidos internos, con cuatro grupos) y `comunesASBuscar`, que
// elige a qué líderes y recruiters mirarles los contactos en común.
// 0.8.6: rol «Probable hiring manager», las 6 mejores fichas al juntar las dos partes (`elegirContactos`, igual que en
// src/lib/contactos2.ts) y los requisitos del aviso que la persona no cumple (`bloqueosDe`).
(function (root) {
  const ROLES = {
    puede_referirte: "Puede referirte",
    hiring_manager: "Probable hiring manager",
    lider_area: "Líder del área",
    jefe_directo: "Probable jefe directo",
    equipo: "Equipo",
    recruiting: "Recruiting",
    recruiting_liderazgo: "Recruiting de liderazgo",
    puede_presentarte: "Puede presentarte",
    par: "Par en el equipo",
  };
  /** Pestañas y grupos de la página (0.8.1), en orden. */
  const PESTANAS = [
    { id: "decide", label: "Quién decide", grupos: ["decide"] },
    { id: "recruiting", label: "Recruiting", grupos: ["recruiting"] },
    { id: "referidos", label: "Referidos internos", grupos: ["conoce_lider", "conoce_recruiting", "en_empresa", "pares"] },
  ];
  const GRUPOS = {
    decide: { titulo: "Quién decide", vacio: "No encontramos a quienes lideran el área." },
    recruiting: { titulo: "Recruiting", vacio: "No encontramos recruiters que lleven esta búsqueda." },
    conoce_lider: { titulo: "1. Contactos tuyos que conocen a quien decide", vacio: "Ninguno de tus contactos aparece conectado con quienes deciden." },
    conoce_recruiting: { titulo: "2. Contactos tuyos que conocen a recruiting", vacio: "Ninguno de tus contactos aparece conectado con recruiting." },
    en_empresa: { titulo: "3. Contactos tuyos que trabajan en la empresa", vacio: "No tenés contactos directos que trabajen hoy en la empresa." },
    pares: { titulo: "4. Pares en el equipo del puesto", vacio: "No encontramos gente del equipo a la par o por debajo del puesto." },
  };
  /** Las búsquedas guardadas por la 0.5.x tenían otro tipo de contacto. */
  const OLD_TYPES = { hiring_manager: "jefe_directo", recruiter: "recruiting", people: "recruiting" };
  const CONFIANZA = { alta: "Alta", media: "Media", baja: "Baja" };
  const GRADO = { 1: "1.er grado", 2: "2.º grado", 3: "3.er grado", fuera: "Fuera de tu red" };

  const rolOf = (c) => c.rol || OLD_TYPES[c.tipo] || "equipo";
  /** Grupo de una ficha; las guardadas antes de la 0.8.1 no lo traen y se deduce del rol. */
  function grupoOf(c) {
    if (c.grupo && GRUPOS[c.grupo]) return c.grupo;
    const rol = rolOf(c);
    if (rol === "puede_presentarte") return "conoce_lider";
    if (rol === "puede_referirte") return "en_empresa";
    if (rol === "recruiting" || rol === "recruiting_liderazgo") return "recruiting";
    if (rol === "hiring_manager" || rol === "lider_area" || rol === "jefe_directo") return "decide";
    return "pares";
  }
  const pestanaOf = (c) => PESTANAS.find((p) => p.grupos.includes(grupoOf(c))).id;

  /** Búsqueda de personas de LinkedIn con «contactos en común» (la que lee linkedin.js en el perfil), o "". */
  function comunesSeguro(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === "https:" && /(^|\.)linkedin\.com$/i.test(u.hostname) && u.pathname.startsWith("/search/results/people") && /onnectionOf/.test(u.search) ? u.href : "";
    } catch {
      return "";
    }
  }

  /**
   * A quiénes mirarles los contactos en común (0.8.1): los 2 primeros de liderazgo y los 2 primeros de recruiting
   * (en el orden de la preselección) que se abrieron y tienen el link. Como mucho 4 búsquedas más en LinkedIn.
   * `tarjetas`: las válidas de la preselección; `comunes`: { url del perfil → link de contactos en común }.
   */
  function comunesASBuscar(tarjetas, comunes) {
    const out = [];
    const pick = (tipos, tipo) => {
      let n = 0;
      for (const t of tarjetas) {
        if (n >= 2) break;
        const url = tipos.includes(t.busqueda) && comunesSeguro((comunes || {})[t.url] || "");
        if (!url || out.some((o) => o.de === t.url)) continue;
        out.push({ tipo, de: t.url, url });
        n++;
      }
    };
    pick(["hiring_manager", "liderazgo"], "contacto_lider");
    pick(["recruiting_liderazgo", "recruiting"], "contacto_recruiting");
    return out;
  }

  /**
   * Suma las tarjetas de una búsqueda de contactos en común. Una persona queda una sola vez, en el grupo de más
   * prioridad: conocer a quien decide pesa más que conocer a recruiting, y las dos más que trabajar en la empresa.
   */
  function sumarComunes(tarjetas, nuevas, tipo, de, max = 12) {
    const out = tarjetas.map((t) => ({ ...t }));
    const rank = (b) => (b === "contacto_lider" ? 0 : b === "contacto_recruiting" ? 1 : 2);
    for (const card of nuevas || []) {
      const old = out.find((t) => t.url === card.url);
      if (old) {
        if (rank(tipo) < rank(old.busqueda)) old.busqueda = tipo;
        if (rank(old.busqueda) < 2 && !(old.conoce || []).includes(de)) old.conoce = [...(old.conoce || []), de].slice(0, 4);
        continue;
      }
      if (out.filter((t) => rank(t.busqueda) < 2).length >= max) continue;
      out.push({ url: card.url, texto: card.texto, busqueda: tipo, conoce: [de] });
    }
    return out;
  }
  /** Las dos partes de las fichas (0.8.2), con las mismas búsquedas que `PARTES` en src/lib/contactos2.ts. */
  const PARTES = {
    decide: ["hiring_manager", "liderazgo", "recruiting", "recruiting_liderazgo"],
    referidos: ["primer_grado", "equipo", "contacto_lider", "contacto_recruiting"],
  };
  /** Cargos de quien decide, igual que `SENIOR_TITLE` de src/lib/contactos2.ts. */
  const SENIOR = /\b(chief|cmo|cro|coo|ceo|cto|cpo|c-level|vp|vice president|vicepresident[ea]|svp|evp|head|director|directora|general manager|gerente general|founder|co-founder|cofounder|fundador[a]?|cofundador[a]?)\b/i;
  /** «Javier, Tomás y 28 contactos más en común» → 28 (alcanza para saber si son muchos). */
  const comunesDe = (texto) => {
    const m = String(texto || "").match(/(\d+)\s+(?:otros?\s+)?(?:contactos?|conexiones|mutual connections?|other mutual connections?)/i);
    return m ? Number(m[1]) : 0;
  };
  /**
   * En qué partes se puede elegir una tarjeta (0.8.7), como `partesDeTarjeta` de src/lib/contactos2.ts: un cargo senior
   * del equipo también va a «quién decide», alguien de liderazgo sin cargo senior también puede ser par, y quien tiene
   * 15 contactos en común o más siempre puede ser referido.
   */
  function partesDe(t) {
    const out = new Set(Object.keys(PARTES).filter((p) => PARTES[p].includes(t.busqueda)));
    if (["primer_grado", "contacto_lider", "contacto_recruiting"].includes(t.busqueda)) return [...out];
    const recruiting = t.busqueda === "recruiting" || t.busqueda === "recruiting_liderazgo";
    if (t.busqueda === "equipo" && SENIOR.test(t.texto || "")) out.add("decide");
    if ((t.busqueda === "hiring_manager" || t.busqueda === "liderazgo") && !SENIOR.test(t.texto || "")) out.add("referidos");
    if (!recruiting && comunesDe(t.texto) >= 15) out.add("referidos");
    return Object.keys(PARTES).filter((p) => out.has(p));
  }
  /** Qué partes tienen tarjetas para armar fichas. */
  const partesCon = (tarjetas) => Object.keys(PARTES).filter((p) => (tarjetas || []).some((t) => partesDe(t).includes(p)));

  /** Las 6 mejores, con el mismo criterio que `elegirContactos` de src/lib/contactos2.ts. */
  const MAX_CONTACTOS = 6;
  const MAX_RECOMENDADOS = 3;
  const TOPE_GRUPO = { decide: 3, recruiting: 2, referidos: 3 };
  /**
   * Por puntaje: primero hasta 3 de quién decide, 2 de recruiting y 3 de referidos; después se completa con las que
   * siguen. Las no verificadas entran sólo si quedan menos de 4. Las fichas sin puntaje (servidor anterior al
   * 08/12/2026) quedan todas, en su orden.
   */
  function elegirContactos(lista, max = MAX_CONTACTOS) {
    if (!lista.some((c) => typeof c.puntaje === "number")) return lista;
    const orden = lista.map((c, i) => ({ c, i })).sort((a, b) => (b.c.puntaje || 0) - (a.c.puntaje || 0) || a.i - b.i).map(({ c }) => c);
    const out = [];
    const usados = {};
    for (const c of orden) {
      if (out.length >= max || c.verificado === false) continue;
      const p = pestanaOf(c);
      if ((usados[p] || 0) >= TOPE_GRUPO[p]) continue;
      usados[p] = (usados[p] || 0) + 1;
      out.push(c);
    }
    for (const c of orden) if (out.length < max && c.verificado !== false && !out.includes(c)) out.push(c);
    for (const c of orden) if (out.length < 4 && !out.includes(c)) out.push(c);
    return out.sort((a, b) => (b.puntaje || 0) - (a.puntaje || 0)).map((c, i) => ({ ...c, recomendado: i < MAX_RECOMENDADOS }));
  }

  /**
   * Junta las fichas de las dos partes (0.8.2): primero quién decide y recruiting, después referidos internos; cada
   * persona una vez, y desde la 0.8.6 sólo las 6 mejores. Los «te puede presentar» se recalculan con la lista final
   * (cada parte sólo veía la suya). Del contexto, los caminos para que te presenten salen de la parte de referidos; el
   * resto, de la otra.
   */
  function unirFichas(decide, referidos) {
    const seen = new Set();
    const todos = [];
    for (const c of [...((decide && decide.contactos) || []), ...((referidos && referidos.contactos) || [])]) {
      if (!c || !c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      const { presentadores, ...resto } = c;
      todos.push(resto);
    }
    const contactos = elegirContactos(todos);
    for (const c of contactos) {
      const presentadores = contactos.filter((x) => (x.conoce || []).some((p) => p.url === c.url)).map((x) => ({ nombre: x.nombre, url: x.url }));
      if (presentadores.length) c.presentadores = presentadores;
    }
    const a = (decide && decide.contexto) || {};
    const b = (referidos && referidos.contexto) || {};
    const contexto = {
      antiguedad: a.antiguedad || b.antiguedad || "",
      posts: a.posts || b.posts || "",
      caminos: b.caminos || a.caminos || "",
      orden_notas: a.orden_notas || b.orden_notas || "",
    };
    return { contexto, contactos, promptVersion: (decide && decide.promptVersion) || (referidos && referidos.promptVersion) || "" };
  }

  /**
   * Embudo de cada contacto (0.8.2). A quien no es contacto tuyo: invitación pendiente → enviada → mensaje enviado. A
   * tus contactos (1.er grado) no se les manda invitación: mensaje pendiente → enviado. Aparte, «Descartado».
   */
  const EMBUDO = {
    invitacion: [
      { id: "pendiente", label: "Invitación pendiente" },
      { id: "enviada", label: "Invitación enviada" },
      { id: "mensaje", label: "Mensaje enviado" },
    ],
    contacto: [
      { id: "pendiente", label: "Mensaje pendiente" },
      { id: "mensaje", label: "Mensaje enviado" },
    ],
  };
  const MOTIVOS = ["No es del área", "Ya no trabaja ahí", "Otra sede o equipo", "Otro motivo"];
  const embudoOf = (c) => (c.grado === "1" ? EMBUDO.contacto : EMBUDO.invitacion);
  /** Etapa del embudo según el estado guardado («preparada» sigue pendiente: falta que toque «Enviar»). */
  function etapaOf(c) {
    if (c.estado === "descartado") return "descartado";
    if (c.estado === "mensaje") return "mensaje";
    if ((c.estado === "invitado" || c.estado === "conectado") && c.grado !== "1") return "enviada";
    return "pendiente";
  }
  /** Estado que se guarda al tocar una etapa. */
  const ESTADO_DE_ETAPA = { pendiente: "sugerido", enviada: "invitado", mensaje: "mensaje" };
  /** Cuántos hay en cada etapa (los de 1.er grado sin mensaje cuentan como pendientes). */
  function totales(contactos) {
    const out = { pendiente: 0, enviada: 0, mensaje: 0, descartado: 0 };
    for (const c of contactos || []) out[etapaOf(c)]++;
    return out;
  }

  /* ---------- Requisitos que dejan afuera (0.8.6) ---------- */

  const NOMBRE_PAIS = { US: "EE. UU." };
  const PAIS_DE_EMPRESA = [[/estados unidos|united states|ee\.? ?uu/i, "US"]];
  /** País de un requisito: el que dice, o el de la empresa. */
  function paisDe(r, vacante) {
    if (r.pais) return r.pais;
    const hit = PAIS_DE_EMPRESA.find(([re]) => re.test(String((vacante && vacante.pais_empresa) || "")));
    return hit ? hit[1] : "";
  }

  /**
   * Requisitos del aviso (ciudadanía, residencia, ITAR, clearance, sin sponsorship) que la persona no cumple según
   * «Tus datos para formularios», o que no se pueden saber porque no los cargó. Se muestran antes de los contactos.
   * Devuelve [{ tipo, estado: "no_cumple" | "revisar" | "sin_datos", texto, cita }]. `datos`: lo guardado en `datos`.
   */
  function bloqueosDe(vacante, datos) {
    const out = [];
    for (const r of (vacante && vacante.requisitos) || []) {
      const pais = paisDe(r, vacante);
      const lugar = NOMBRE_PAIS[pais] || pais || "el país del puesto";
      const p = (datos && datos.paises && datos.paises[pais]) || {};
      const cita = one(r.texto);
      const add = (estado, texto) => out.push({ tipo: r.tipo, estado, texto, cita });
      const faltan = `No cargaste tu situación en ${lugar} en «Tus datos para formularios»: revisala antes de escribirle a nadie.`;
      if (r.tipo === "ciudadania") {
        if (p.ciudadano === "si") continue;
        if (p.ciudadano === "no") add("no_cumple", `El aviso pide ciudadanía de ${lugar} y según tus datos no la tenés: es probable que este requisito te deje afuera.`);
        else add("sin_datos", `El aviso pide ciudadanía de ${lugar}. ${faltan}`);
      } else if (r.tipo === "itar" || r.tipo === "residencia") {
        const que = r.tipo === "itar" ? `ciudadanía o residencia permanente de ${lugar} (ITAR, controles de exportación)` : `ciudadanía o residencia permanente de ${lugar}`;
        if (p.ciudadano === "si") continue;
        if (p.ciudadano === "no" && p.permiso === "si") add("revisar", `El aviso pide ${que}. Tenés permiso de trabajo allá: confirmá que sea residencia permanente antes de escribirle a nadie.`);
        else if (p.ciudadano === "no" || p.permiso === "no") add("no_cumple", `El aviso pide ${que} y según tus datos no la tenés: es probable que este requisito te deje afuera.`);
        else add("sin_datos", `El aviso pide ${que}. ${faltan}`);
      } else if (r.tipo === "clearance") {
        add("revisar", `El aviso pide una habilitación de seguridad (clearance) de ${lugar}. Si no la tenés, es probable que te deje afuera.`);
      } else if (r.tipo === "sin_sponsorship") {
        if (p.ciudadano === "si" || p.sponsor === "no") continue;
        if (p.sponsor === "si") add("no_cumple", `El aviso dice que no patrocinan visa y según tus datos necesitás sponsorship en ${lugar}.`);
        else if (pais) add("sin_datos", `El aviso dice que no patrocinan visa. ${faltan}`);
      }
    }
    return out;
  }

  const rolLabel = (c) => ROLES[rolOf(c)] || "";
  const gradoLabel = (c) => GRADO[c.grado] || "";
  const confianzaLabel = (c) => CONFIANZA[c.confianza] || "";
  const one = (s) => String(s || "").replace(/\s+/g, " ").trim();

  function fichaMarkdown(c, i) {
    const head = [rolLabel(c), confianzaLabel(c) && `confianza ${confianzaLabel(c).toLowerCase()}`, gradoLabel(c)].filter(Boolean).join(" · ");
    const lines = [`#### ${i + 1}. ${one(c.nombre)}: ${one(c.cargo)}`, head, [one(c.sede), c.url].filter(Boolean).join(" · ")];
    const etapa = etapaOf(c);
    if (etapa !== "pendiente") lines.push(`Seguimiento: ${embudoOf(c).find((e) => e.id === etapa).label}`);
    if (c.porque) lines.push(`Por qué: ${one(c.porque)}`);
    if (c.verificado === false) lines.push("No verificado: no pudimos confirmar que trabaje en la unidad del puesto.");
    if ((c.conoce || []).length) lines.push(`Te puede presentar a: ${c.conoce.map((p) => one(p.nombre)).join(", ")}`);
    if ((c.presentadores || []).length) lines.push(`Te puede presentar: ${c.presentadores.map((p) => one(p.nombre)).join(", ")} (tu contacto)`);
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

  /** Todo en texto plano con formato markdown: contexto y las fichas de cada pestaña y grupo. */
  function toMarkdown(set) {
    // Los descartados (0.8.2) no se copian.
    const contactos = (set.contactos || []).filter((c) => etapaOf(c) !== "descartado");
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
    let n = 0;
    for (const p of PESTANAS) {
      const enPestana = contactos.filter((c) => pestanaOf(c) === p.id);
      if (!enPestana.length) continue;
      out.push("", `## ${p.label}`);
      for (const g of p.grupos) {
        const lista = enPestana.filter((c) => grupoOf(c) === g);
        if (!lista.length) continue;
        if (p.grupos.length > 1) out.push("", `### ${GRUPOS[g].titulo}`);
        for (const c of lista) out.push("", fichaMarkdown(c, n++));
      }
    }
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

  root.MARU_CONTACTOS = { ROLES, PESTANAS, GRUPOS, rolOf, rolLabel, grupoOf, pestanaOf, gradoLabel, confianzaLabel, comunesASBuscar, sumarComunes, PARTES, partesCon, elegirContactos, unirFichas, bloqueosDe, EMBUDO, MOTIVOS, embudoOf, etapaOf, ESTADO_DE_ETAPA, totales, toMarkdown, toJson };
})(typeof self !== "undefined" ? self : globalThis);
