// Tus datos para formularios (0.8.0): lo que piden los formularios y no está en el CV.
// Se guardan en este navegador (chrome.storage.local, clave `datos`). Para el servidor se pasan a texto (`extras`,
// el mismo formato de siempre), salvo las respuestas de igualdad de oportunidades: esas no salen del navegador y
// las completa la extensión sola, eligiendo la opción del formulario.
// Lo usan background.js (importScripts), datos.html y popup.html.
(() => {
  const COUNTRIES = [
    ["AR", "Argentina"],
    ["US", "Estados Unidos"],
    ["ES", "España"],
    ["CA", "Canadá"],
    ["GB", "Reino Unido"],
    ["MX", "México"],
    ["BR", "Brasil"],
    ["CL", "Chile"],
    ["CO", "Colombia"],
    ["UY", "Uruguay"],
    ["DE", "Alemania"],
    ["IE", "Irlanda"],
    ["NL", "Países Bajos"],
    ["PT", "Portugal"],
  ];
  const COUNTRY_NAME = Object.fromEntries(COUNTRIES);

  const SITUACIONES = [
    "Ciudadanía",
    "Residencia permanente",
    "Visa o permiso de trabajo vigente",
    "Ciudadanía de la Unión Europea",
    "Sin permiso de trabajo actual",
  ];
  const DISPONIBILIDAD = ["Inmediata", "Con 2 semanas de preaviso", "Con 30 días de preaviso", "Con 60 días de preaviso", "Con 90 días de preaviso"];
  const FUENTES = ["LinkedIn", "Sitio de la empresa", "Me lo recomendó alguien de la empresa", "Bolsa de empleo", "Otro"];
  const MONEDAS = ["USD", "EUR", "ARS", "GBP", "MXN", "BRL", "CLP", "COP", "UYU", "CAD"];
  const MODALIDADES = [
    ["remoto", "Remoto"],
    ["hibrido", "Híbrido"],
    ["presencial", "Presencial"],
  ];

  const DECLINE = /decline|prefer not|not wish|don'?t wish|do not wish|choose not|rather not|not to (answer|disclose|say|self)|prefiero no|no deseo|no quiero (responder|decir|identificar)|prefiro n[aã]o|n[aã]o desejo/i;
  /** Preguntas de igualdad de oportunidades (EEO). `re`: la pregunta; cada valor, cómo se reconoce su opción. */
  const EEO = [
    {
      key: "genero",
      label: "Género",
      re: /\bgender\b|g[eé]nero|\bsex\b|\bsexo\b/i,
      values: [
        ["mujer", "Mujer", /^(female|woman|women|mujer|femenino|feminino)\b/i],
        ["hombre", "Hombre", /^(male|man|men|hombre|masculino|var[oó]n)\b/i],
        ["no-binario", "No binario", /non-?binary|no binari|n[aã]o bin[aá]ri/i],
      ],
    },
    {
      key: "hispano",
      label: "¿Sos de origen hispano o latino?",
      re: /hispanic|latin[oax]/i,
      values: [
        ["si", "Sí", /^(yes|s[ií]|sim)\b|^hispanic or latin/i],
        ["no", "No", /^(no|n[aã]o)\b|not hispanic/i],
      ],
    },
    {
      key: "raza",
      label: "Raza o etnia",
      re: /\brace\b|racial|ethnicit|\braza\b|etnia|[eé]tnic/i,
      values: [
        ["hispano", "Hispano o latino", /hispanic|latin/i],
        ["blanco", "Blanco", /^white\b|^blanc/i],
        ["negro", "Negro o afroamericano", /black|african|afro|negr/i],
        ["asiatico", "Asiático", /^asian|asi[aá]tic/i],
        ["indigena", "Indígena americano o nativo de Alaska", /american indian|alaska|ind[ií]gena|native american/i],
        ["isleno", "Nativo de Hawái o de otras islas del Pacífico", /hawaiian|pacific islander/i],
        ["dos-o-mas", "Dos o más razas", /two or more|dos o m[aá]s|mixed|multiracial/i],
      ],
    },
    {
      key: "veterano",
      label: "¿Sos veterano de las fuerzas armadas de EE. UU.?",
      re: /veteran|veterano|military service/i,
      values: [
        ["no", "No", /^(no|n[aã]o)\b|not a (protected )?veteran|i am not/i],
        ["si", "Sí", /^(yes|s[ií])\b|i identify as one or more|^i am a (protected )?veteran/i],
      ],
    },
    {
      key: "discapacidad",
      label: "¿Tenés alguna discapacidad?",
      re: /disabilit|discapacidad|defici[eê]ncia/i,
      values: [
        ["no", "No", /^(no|n[aã]o)\b|do not have a disability|don'?t have a disability|i do not have/i],
        ["si", "Sí", /^(yes|s[ií]|sim)\b|^i have (had )?a disab/i],
      ],
    },
    {
      key: "lgbtq",
      label: "¿Te identificás como LGBTQ+?",
      re: /lgbt|sexual orientation|orientaci[oó]n sexual|transgender|trans\b/i,
      values: [
        ["no", "No", /^(no|n[aã]o)\b|heterosexual|straight/i],
        ["si", "Sí", /^(yes|s[ií]|sim)\b/i],
      ],
    },
  ];

  function emptyDatos() {
    return {
      v: 1,
      paises: {},
      salarioAnual: { moneda: "USD", monto: "" },
      salarioMensual: { moneda: "USD", monto: "" },
      disponibilidad: "",
      fechaInicio: "",
      modalidad: [],
      fuente: "",
      otros: "",
      eeo: { activo: false },
    };
  }

  const str = (v, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
  const yn = (v) => (v === "si" || v === "no" ? v : "");

  /** Lo guardado, con la forma de siempre (campos de más se descartan; los que faltan, vacíos). */
  function normalizeDatos(raw) {
    const d = emptyDatos();
    if (!raw || typeof raw !== "object") return d;
    if (raw.paises && typeof raw.paises === "object") {
      for (const [code, p] of Object.entries(raw.paises)) {
        if (!COUNTRY_NAME[code] && !/^[A-Z]{2}$/.test(code)) continue;
        const x = p && typeof p === "object" ? p : {};
        d.paises[code] = { nombre: str(x.nombre, 60) || COUNTRY_NAME[code] || code, ciudadano: yn(x.ciudadano), permiso: yn(x.permiso), sponsor: yn(x.sponsor), situacion: str(x.situacion, 120), mudarse: !!x.mudarse };
      }
    }
    for (const k of ["salarioAnual", "salarioMensual"]) {
      const s = raw[k] && typeof raw[k] === "object" ? raw[k] : {};
      d[k] = { moneda: typeof s.moneda === "string" ? s.moneda.slice(0, 8) : "USD", monto: str(s.monto, 120) };
    }
    d.disponibilidad = str(raw.disponibilidad, 200);
    d.fechaInicio = str(raw.fechaInicio, 120);
    d.modalidad = Array.isArray(raw.modalidad) ? raw.modalidad.filter((m) => MODALIDADES.some(([v]) => v === m)) : [];
    d.fuente = str(raw.fuente, 200);
    d.otros = str(raw.otros, 1000);
    const e = raw.eeo && typeof raw.eeo === "object" ? raw.eeo : {};
    d.eeo = { activo: !!e.activo };
    for (const q of EEO) {
      const v = e[q.key];
      if (v === "decline" || q.values.some(([val]) => val === v)) d.eeo[q.key] = v;
    }
    return d;
  }

  /** Los datos de la 0.7.2 y anteriores eran texto («Dato: valor» por línea): se pasan a la forma nueva. */
  function fromExtras(text) {
    const d = emptyDatos();
    const otros = [];
    for (const line of String(text || "").split("\n")) {
      const m = line.match(/^\s*([^:]{2,40}):\s*(.+)$/);
      const name = m ? m[1].trim().toLowerCase() : "";
      const value = m ? m[2].trim() : line.trim();
      if (!value) continue;
      if (/^pretensi/.test(name)) d.salarioMensual = { moneda: "", monto: value };
      else if (/^disponibilidad/.test(name)) d.disponibilidad = value;
      else if (/^fecha de inicio/.test(name)) d.fechaInicio = value;
      else otros.push(line.trim());
    }
    d.otros = otros.join("\n").slice(0, 1000);
    return d;
  }

  /** «USD 120.000»; sin monto no hay pretensión (la moneda sola viene elegida por defecto). */
  const money = (s) => (String(s.monto || "").trim() ? [s.moneda, s.monto].map((x) => String(x || "").trim()).filter(Boolean).join(" ") : "");

  function countryLine(p) {
    const parts = [];
    if (p.ciudadano) parts.push(p.ciudadano === "si" ? "soy ciudadano" : "no soy ciudadano");
    if (p.permiso) parts.push(p.permiso === "si" ? "tengo permiso para trabajar hoy" : "no tengo permiso para trabajar hoy");
    if (p.sponsor) parts.push(p.sponsor === "si" ? "necesito sponsorship de visa, ahora o más adelante" : "no necesito sponsorship de visa");
    if (p.situacion) parts.push(`situación: ${p.situacion.toLowerCase()}`);
    parts.push(p.mudarse ? "me mudaría" : "no me mudaría");
    return `- ${p.nombre}: ${parts.join("; ")}.`;
  }

  /**
   * El texto para el servidor (`extras`): mismo formato que antes, con un dato por línea. Las respuestas de
   * igualdad de oportunidades no van: no salen del navegador.
   */
  function toExtras(raw) {
    const d = normalizeDatos(raw);
    const lines = [];
    const anual = money(d.salarioAnual);
    const mensual = money(d.salarioMensual);
    if (anual) lines.push(`Pretensión salarial anual: ${anual}`);
    if (mensual) lines.push(`Pretensión salarial mensual: ${mensual}`);
    if (d.disponibilidad) lines.push(`Disponibilidad: ${d.disponibilidad}`);
    if (d.fechaInicio) lines.push(`Fecha de inicio: ${d.fechaInicio}`);
    if (d.modalidad.length) lines.push(`Modalidad: ${d.modalidad.map((m) => MODALIDADES.find(([v]) => v === m)[1].toLowerCase()).join(", ")}`);
    if (d.fuente) lines.push(`Cómo me enteré de los avisos: ${d.fuente}`);
    const paises = Object.values(d.paises);
    if (paises.length) lines.push(`Permiso de trabajo por país (países donde quiero trabajar):\n${paises.map(countryLine).join("\n")}`);
    if (d.otros.trim()) lines.push(`Otros datos: ${d.otros.trim()}`);
    return lines.join("\n");
  }

  /** Lo que falta para que Maru complete lo más común, en el orden en que se muestra. */
  function missing(raw) {
    const d = normalizeDatos(raw);
    const out = [];
    if (!Object.keys(d.paises).length) out.push("tus países y permisos de trabajo");
    if (!money(d.salarioAnual) && !money(d.salarioMensual)) out.push("tu pretensión salarial");
    if (!d.disponibilidad) out.push("cuándo podés empezar");
    if (!d.fechaInicio) out.push("tu fecha de inicio");
    if (!d.modalidad.length) out.push("la modalidad");
    return out;
  }

  /** Una línea para el panel y el popup: qué falta o que está completo. */
  function status(raw) {
    const m = missing(raw);
    if (!m.length) return { ok: true, text: "Completos" };
    if (m.length === 1) return { ok: false, text: `Falta ${m[0]}` };
    return { ok: false, text: `Faltan ${m[0]} y ${m.length - 1} ${m.length === 2 ? "dato más" : "datos más"}` };
  }

  const isEeo = (text) => EEO.find((q) => q.re.test(text)) || null;

  /** La opción del formulario para un valor guardado ("decline": la de no responder). */
  function pickOption(q, value, options) {
    const opts = (options || []).map((o) => String(o));
    if (value === "decline") return opts.find((o) => DECLINE.test(o)) || null;
    const entry = q.values.find(([v]) => v === value);
    if (!entry) return null;
    const re = entry[2];
    const hits = opts.filter((o) => !DECLINE.test(o) && re.test(o.trim()));
    return hits.length ? hits[0] : null;
  }

  /**
   * Respuestas locales a las preguntas de igualdad de oportunidades, sólo si la persona las activó.
   * Devuelve [{ id, valor, revisar, nota }] con el texto exacto de la opción. Sin respuesta guardada, «Prefiero no
   * responder» si el formulario la ofrece; si no la hay, la pregunta queda para la persona.
   */
  function eeoAnswers(fields, raw) {
    const d = normalizeDatos(raw);
    if (!d.eeo.activo) return [];
    const out = [];
    for (const f of fields || []) {
      if (!["seleccion", "opcion_unica", "multiple"].includes(f.tipo)) continue;
      const q = isEeo(`${f.etiqueta || ""} ${f.ayuda || ""}`);
      if (!q) continue;
      const value = d.eeo[q.key] || "decline";
      const valor = pickOption(q, value, f.opciones);
      if (valor) out.push({ id: f.id, valor, revisar: false, nota: "" });
    }
    return out;
  }

  self.MARU_DATOS = { COUNTRIES, COUNTRY_NAME, SITUACIONES, DISPONIBILIDAD, FUENTES, MONEDAS, MODALIDADES, EEO, emptyDatos, normalizeDatos, fromExtras, toExtras, missing, status, isEeo, eeoAnswers };
})();
