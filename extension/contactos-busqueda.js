// Búsqueda de contactos de una vacante (0.8.2). Corre en el service worker (background.js), no en la página de
// contactos: Chrome frena los temporizadores de las pestañas ocultas a uno por minuto y, con la página de fondo, una
// búsqueda de 3 minutos tardaba 40. También lo carga contactos.html, que usa las funciones compartidas.
//
// Cada paso queda guardado en `set.progreso`: si algo se corta (se reinició Chrome, se cerró la pestaña de LinkedIn,
// falló un pedido), «Retomar» sigue desde ahí sin volver a usar el cupo. Un paso que falla por algo que no es de la
// persona (LinkedIn no dibujó la página, por ejemplo) se saltea y queda contado en `stats.fallos`.
//
// Las fichas se piden en dos partes en paralelo (quién decide y recruiting; referidos internos), cada una con un
// reintento. Si una parte falla, la otra se muestra igual y queda «Reintentar las fichas que faltan».
(function (root) {
  const DEFAULT_SERVER = "https://www.marucoach.com";
  const LINKEDIN = "https://www.linkedin.com/*";
  const COMPANY_ID_TOKEN = "EMPRESA_ID";
  /** El id de una empresa en LinkedIn no cambia: se guarda un mes para no abrir su página en cada vacante. */
  const COMPANY_ID_TTL = 30 * 24 * 60 * 60 * 1000;
  const LOGIN_ERROR = "Ingresá a LinkedIn en este Chrome y tocá «Retomar».";
  /** Cada cuánto la búsqueda avisa que sigue viva (y mantiene despierto al service worker). */
  const LATIDO_MS = 20000;
  /** Sin latido por más que esto, la búsqueda se cortó: la página ofrece «Retomar». */
  const CORTADA_MS = 150000;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const X = () => root.MARU_CONTACTOS;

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
  const getSet = async (key) => (await sets()).find((s) => s.key === key) || null;

  /** Cambia el set de una vacante (patch es un objeto o una función que recibe el set y devuelve el nuevo). */
  let cola = Promise.resolve();
  function updateSet(key, patch) {
    // En fila: el latido y los pasos escriben el mismo set y no se pueden pisar.
    const run = cola.then(async () => {
      const all = await sets();
      const i = all.findIndex((s) => s.key === key);
      if (i < 0) return null;
      all[i] = typeof patch === "function" ? patch(all[i]) : { ...all[i], ...patch };
      await chrome.storage.local.set({ contactSets: all });
      return all[i];
    });
    cola = run.catch(() => {});
    return run;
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

  /** `stream`: el servidor responde enseguida y manda el JSON cuando lo tiene (ver src/lib/streamJson.ts). */
  async function api(path, body, { stream = false } = {}) {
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
          ...(stream ? { "X-Maru-Stream": "1" } : {}),
        },
        body: JSON.stringify(body),
      });
    } catch {
      throw new UserError(`No pudimos conectar con Maru (${base}). Revisá tu conexión y probá de nuevo.`);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      // La respuesta se cortó a mitad de camino.
      if (stream && res.ok) throw new UserError("Se cortó la conexión con Maru mientras armaba las fichas. Probá de nuevo.");
      data = {};
    }
    const status = res.ok && data && typeof data.httpStatus === "number" ? data.httpStatus : res.status;
    if (status >= 400) {
      const upgrade = data.code === "PLAN_LIMIT" && data.upgradeUrl ? [{ label: "Ver planes", href: new URL(data.upgradeUrl, base).href }] : [];
      // Sin la sesión de Maru en este Chrome: la búsqueda de contactos usa IA y exige cuenta.
      const login = data.code === "AUTH_REQUIRED" ? [{ label: "Ingresar en Maru", href: new URL(data.loginUrl || "/api/auth/google?next=/extension", base).href }] : [];
      const err = new UserError(data.error || `Algo falló del lado de Maru (error ${status}).`, [...login, ...upgrade]);
      err.status = status;
      err.code = data.code || "";
      throw err;
    }
    return data;
  }

  /* ---------- Pestañas de LinkedIn ---------- */

  /** Espera a que la pestaña termine de cargar (o 20 segundos). Si se cerró, tira un error con `cerrada`. */
  async function loaded(tabId, ms = 20000) {
    await sleep(600);
    for (let t = 0; t < ms; t += 400) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw Object.assign(new UserError("Se cerró la pestaña de LinkedIn. Probá de nuevo."), { cerrada: true });
      if (tab.status === "complete" && !tab.pendingUrl) return tab;
      await sleep(400);
    }
    return chrome.tabs.get(tabId);
  }

  const onLoginWall = (url) => /linkedin\.com\/(login|authwall|checkpoint|uas\/login|signup)/.test(url || "");

  /**
   * Espera a que la pestaña ya esté en la página pedida (la navegación arrancó a dibujarla), sin esperar a que termine
   * de cargar todo (0.8.5): LinkedIn sigue bajando imágenes y publicidad varios segundos después de tener el contenido,
   * y executeScript igual espera a que el documento esté listo. Si se cerró, tira un error con `cerrada`.
   */
  async function enLaPagina(tabId, ms = 20000) {
    for (let t = 0; t < ms; t += 250) {
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) throw Object.assign(new UserError("Se cerró la pestaña de LinkedIn. Probá de nuevo."), { cerrada: true });
      if (!tab.pendingUrl && /^https:\/\//.test(tab.url || "")) return tab;
      await sleep(250);
    }
    return chrome.tabs.get(tabId);
  }

  /** Corre una función de linkedin.js en la pestaña, apenas la página está ahí (linkedin.js espera a que LinkedIn dibuje). */
  async function inLinkedIn(tabId, name, args = []) {
    const tab = await enLaPagina(tabId);
    if (onLoginWall(tab.url)) return { login: true };
    await chrome.scripting.executeScript({ target: { tabId }, files: ["linkedin.js"] });
    const [r] = await chrome.scripting.executeScript({ target: { tabId }, func: (n, a) => window.__maruLinkedIn[n](...a), args: [name, args] });
    return (r && r.result) || { timeout: true };
  }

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
   * Páginas de LinkedIn que se leen a la vez (0.8.5), como quien abre varios perfiles en pestañas. Las navegaciones
   * siguen arrancando de a una, con la pausa de arriba entre cada una: lo que se superpone es la espera a que LinkedIn
   * dibuje cada página, que en segundo plano se llevaba casi todo el tiempo (unos 35 segundos por página).
   */
  const A_LA_VEZ = 3;

  /** Corre funciones con como mucho `n` a la vez. */
  function limitador(n) {
    let activos = 0;
    const cola = [];
    return async (fn) => {
      while (activos >= n) await new Promise((r) => cola.push(r));
      activos++;
      try {
        return await fn();
      } finally {
        activos--;
        const next = cola.shift();
        if (next) next();
      }
    };
  }

  /** Un paso que no se llegó a hacer porque LinkedIn frenó o la búsqueda se cortó: no cuenta como hecho ni como falla. */
  class Omitido extends Error {}

  /**
   * La búsqueda filtrada por «Empresa actual» con uno o más ids (0.8.6): en la url, `["EMPRESA_ID"]` va codificado
   * (`%5B%22EMPRESA_ID%22%5D`), así que varios ids se separan con `","` codificado.
   */
  const conEmpresas = (url, ids) => url.replace(COMPANY_ID_TOKEN, ids.map(encodeURIComponent).join("%22%2C%22"));

  /** Link para que la persona siga buscando sola: quienes trabajan hoy en la empresa o, sin el id, la primera búsqueda. */
  function searchLink(companyId, busquedas) {
    if (companyId) return `https://www.linkedin.com/search/results/people/?currentCompany=${encodeURIComponent(JSON.stringify([companyId]))}&origin=FACETED_SEARCH`;
    return (busquedas && busquedas[0] && busquedas[0].url) || "https://www.linkedin.com/search/results/people/";
  }

  /* ---------- Fases (las muestra la página) ---------- */

  const FASES = [
    { id: "vacante", label: "Leer la vacante" },
    { id: "personas", label: "Buscar personas en tu LinkedIn" },
    { id: "posts", label: "Buscar posts recientes" },
    { id: "perfiles", label: "Leer los perfiles" },
    { id: "comunes", label: "Buscar contactos en común" },
    { id: "fichas", label: "Armar las fichas y las notas" },
  ];

  const PASOS = {
    primer_grado: (e) => `Buscando tus contactos directos en ${e}…`,
    hiring_manager: (e) => `Buscando a quien sería tu hiring manager en ${e}…`,
    liderazgo: (e) => `Buscando a quienes lideran el área en ${e}…`,
    equipo: () => "Buscando al equipo de la vacante…",
    recruiting: () => "Buscando a quienes reclutan para el área…",
    recruiting_liderazgo: () => "Buscando recruiting de liderazgo…",
  };

  /** Pasos de LinkedIn que faltan, para la barra (cada uno es una página). */
  function totalPasos(p) {
    const comunes = p.preseleccion ? X().comunesASBuscar(p.tarjetas, p.comunes).length : 4;
    const abrir = p.preseleccion ? p.abrir.length : 10;
    return 1 + (p.plan.busquedas || []).length + (p.plan.posts || []).length + 1 + abrir + comunes;
  }

  /* ---------- Buscar ---------- */

  const corriendo = new Set();

  /**
   * Busca los contactos de la vacante `key`. `modo`: "nuevo" empieza de cero (usa una búsqueda del cupo), "retomar"
   * sigue desde lo guardado y "fichas" sólo arma las fichas que faltan. `donde`: la ventana y la posición de la
   * página de contactos, para abrir LinkedIn al lado.
   */
  async function buscar(key, modo = "nuevo", donde = {}) {
    if (corriendo.has(key)) return { running: true };
    corriendo.add(key);
    let latido = null;
    const t0 = Date.now();
    try {
      let set = await getSet(key);
      if (!set) throw new UserError("No encontramos la vacante. Volvé al aviso, abrí Maru y tocá «Contactos de esta vacante».");
      if (!(await chrome.permissions.contains({ origins: [LINKEDIN] }))) {
        throw new UserError("Maru necesita permiso para LinkedIn. Volvé al aviso, abrí Maru, tocá «Contactos de esta vacante» y aceptá el permiso.");
      }
      const previos = set.contactos || [];
      let p = modo === "nuevo" || !set.progreso || !set.progreso.plan ? null : set.progreso;
      if (modo === "fichas" && !(p && p.listoLinkedIn)) modo = "retomar";
      set = await updateSet(key, (s) => ({
        ...s,
        estado: modo === "fichas" && s.estado === "listo" ? "listo" : "buscando",
        progreso: modo === "nuevo" ? null : s.progreso,
        fichasEstado: modo === "fichas" ? "armando" : "",
        error: "",
        detalle: "",
        reintento: "",
        actions: [],
        started: modo === "nuevo" ? Date.now() : s.started || Date.now(),
        latido: Date.now(),
      }));
      latido = setInterval(() => updateSet(key, { latido: Date.now() }).catch(() => {}), LATIDO_MS);

      // 1. La vacante y qué buscar (cuenta un uso del cupo: sólo al empezar de cero).
      if (!p) {
        await updateSet(key, { fase: "vacante", paso: "Leyendo la vacante…", pct: 2 });
        const plan = await api("/api/contactos/v2/plan", { page: set.page, ...(set.postulacion ? { postulacion: set.postulacion } : {}) });
        const vacante = plan.vacante;
        p = { plan: { busquedas: plan.busquedas || [], posts: plan.posts || [] }, hechos: [], tarjetas: [], posts: [], abrir: [], perfiles: [], comunes: {}, companyId: null, stats: nuevasStats(), fichas: {} };
        set = await updateSet(key, {
          version: 2,
          vacante,
          empresa: vacante.empresa,
          puesto: vacante.puesto,
          quota: typeof plan.remaining === "number" ? { remaining: plan.remaining, limit: plan.limit } : null,
          progreso: p,
        });
      }
      const vacante = set.vacante;

      // 2 a 5. LinkedIn.
      if (!p.listoLinkedIn) p = await enLinkedIn(key, vacante, p, donde);
      const busquedas = p.plan.busquedas;
      const verEnLinkedIn = [{ label: "Ver la búsqueda en LinkedIn", href: searchLink(p.companyId, busquedas) }];
      if (!p.tarjetas.length) {
        throw Object.assign(
          new UserError(
            p.stats.frenado
              ? "LinkedIn frenó las búsquedas por hoy (límite de búsquedas de las cuentas gratis o actividad inusual). Probá de nuevo mañana."
              : `No encontramos en LinkedIn a nadie que trabaje hoy en ${vacante.empresa} con los cargos de quienes suelen decidir sobre esta vacante. Podés buscar a mano desde LinkedIn.`,
            verEnLinkedIn,
          ),
          { final: true },
        );
      }

      // 6. Fichas, en dos partes en paralelo.
      await updateSet(key, { fase: "fichas", paso: "Armando las fichas y las notas…", pct: 85 });
      const { profile } = await chrome.storage.local.get("profile");
      const { siteProfile } = profile ? {} : await chrome.storage.local.get("siteProfile");
      const base = {
        vacante,
        textoVacante: String(set.page.text || "").slice(0, 12000),
        ...(profile || siteProfile ? { profile: profile || siteProfile } : {}),
        tarjetas: p.tarjetas,
        perfiles: p.perfiles,
        posts: p.posts,
      };
      const partes = X().partesCon(p.tarjetas).filter((parte) => !p.fichas[parte]);
      const pedir = async (parte) => {
        try {
          return await api("/api/contactos/v2/fichas", { ...base, parte }, { stream: true });
        } catch (err) {
          if (err instanceof UserError && err.status && err.status < 500 && err.status !== 429) throw err;
          await sleep(3000);
          return api("/api/contactos/v2/fichas", { ...base, parte }, { stream: true });
        }
      };
      const results = await Promise.allSettled(partes.map(pedir));
      const fallas = [];
      results.forEach((r, i) => {
        if (r.status === "fulfilled") p.fichas[partes[i]] = r.value;
        else fallas.push(r.reason);
      });
      const out = X().unirFichas(p.fichas.decide, p.fichas.referidos);
      const faltan = X().partesCon(p.tarjetas).filter((parte) => !p.fichas[parte]);
      if (!out.contactos.length) {
        if (faltan.length) {
          await updateSet(key, { progreso: p });
          throw fallas[0] || new Error("sin fichas");
        }
        const vistos = p.tarjetas.length === 1 ? "1 perfil" : `${p.tarjetas.length} perfiles`;
        throw Object.assign(new UserError(`Miramos ${vistos} de ${vacante.empresa} en LinkedIn, pero ninguno parece decidir ni reclutar para esta vacante. Podés revisarlos vos en LinkedIn.`, verEnLinkedIn), { final: true });
      }
      // Lo que la persona ya hizo con alguien (invitación, nota editada) no se pierde al buscar de nuevo.
      const antes = new Map(previos.map((c) => [c.url, c]));
      const contactos = out.contactos.map((c) => {
        const old = antes.get(c.url);
        if (old && modo === "fichas") return { ...c, ...old, ...(c.presentadores ? { presentadores: c.presentadores } : {}) };
        return old && old.estado && old.estado !== "sugerido" ? { ...c, estado: old.estado, ...(old.descarte ? { descarte: old.descarte } : {}) } : { ...c, estado: "sugerido" };
      });
      const stats = { ...p.stats, segundos: Math.round((Date.now() - (set.started || t0)) / 1000) };
      await updateSet(key, (s) => ({
        ...s,
        estado: "listo",
        fase: "",
        paso: "",
        pct: 100,
        contexto: out.contexto || null,
        contactos,
        stats,
        promptVersion: out.promptVersion || "",
        at: Date.now(),
        fichasFaltan: faltan,
        fichasEstado: faltan.length ? "error" : "",
        detalle: faltan.length ? detalleDe(fallas[0]) : "",
        // Se guarda lo leído sólo si quedan fichas por armar.
        progreso: faltan.length ? p : null,
      }));
      return { ok: true };
    } catch (err) {
      if (!(err instanceof UserError)) console.error(err);
      const s = await getSet(key);
      if (modo === "fichas" && s && s.estado === "listo") {
        await updateSet(key, { fichasEstado: "error", detalle: detalleDe(err) });
        return { ok: false };
      }
      const final = !!(err && (err.final || err.code === "PLAN_LIMIT" || err.code === "EXTENSION_OUTDATED"));
      const avanzado = !!(s && s.progreso && s.progreso.plan);
      await updateSet(key, {
        estado: "error",
        fase: "",
        paso: "",
        error: err instanceof UserError ? err.message : "Algo se cortó a mitad de camino.",
        detalle: err instanceof UserError ? "" : detalleDe(err),
        actions: (err && err.actions) || [],
        // Sin plan todavía, «Retomar» es empezar de cero (no se gastó el cupo si el plan falló).
        reintento: final ? "" : avanzado ? (s.progreso.listoLinkedIn ? "fichas" : "retomar") : "nuevo",
      });
      return { ok: false };
    } finally {
      if (latido) clearInterval(latido);
      corriendo.delete(key);
    }
  }

  const nuevasStats = () => ({ navegaciones: 0, busquedasPersonas: 0, busquedasPosts: 0, perfiles: 0, busquedasComunes: 0, frenado: false, fallos: 0, mostradas: 0, msPaginas: 0 });
  const detalleDe = (err) => String((err && err.message) || err || "").replace(/\s+/g, " ").slice(0, 200);

  /**
   * Lo que Maru hace en el LinkedIn de la persona, en pestañas en segundo plano y con pausas:
   * 1. Busca la empresa y saca su id (se guarda un mes), para filtrar todo por «Empresa actual».
   * 2. Búsquedas de personas: 1.er grado en la empresa, liderazgo, equipo, recruiting y, en puestos senior, recruiting
   *    de liderazgo. Sin el id, por palabras. Junto con ellas, dos búsquedas de posts del último mes.
   * 3. Maru preselecciona sin IA (/api/contactos/v2/preseleccion) y abre como mucho 10 perfiles para leerlos completos.
   * 4. Contactos en común (0.8.1): de los 2 primeros líderes y los 2 primeros recruiters abiertos, la búsqueda de tus
   *    contactos que los conocen (como mucho 4 páginas más).
   * Dentro de 2, 3 y 4 se leen hasta A_LA_VEZ páginas a la vez (0.8.5), pero lo leído se suma en el orden de siempre.
   * Si LinkedIn frena las búsquedas, deja de navegar y sigue con lo que ya leyó. Cada paso hecho queda en `p.hechos`.
   */
  async function enLinkedIn(key, vacante, p, donde) {
    const empresa = vacante.empresa;
    const stats = p.stats;
    const hecho = new Set(p.hechos);
    const abiertas = new Set();
    /** El error que cortó la búsqueda (no hay sesión de LinkedIn, por ejemplo): no se abren más páginas. */
    let cortada = null;
    const guardar = async (patch = {}) => {
      p.hechos = [...hecho];
      const pct = Math.min(84, 5 + Math.round((80 * p.hechos.length) / Math.max(1, totalPasos(p))));
      await updateSet(key, { progreso: p, pct, latido: Date.now(), ...patch });
    };
    // Las navegaciones arrancan de a una y con una pausa humana entre cada una, aunque se lean varias páginas a la vez.
    let fila = Promise.resolve();
    const turno = () => {
      const t = fila.then(async () => {
        if (stats.frenado || cortada) return false;
        if (stats.navegaciones) await humanPause();
        if (stats.frenado || cortada) return false;
        stats.navegaciones++;
        return true;
      });
      fila = t.catch(() => {});
      return t;
    };
    // Mostrar una pestaña (cuando LinkedIn no la dibujó en segundo plano), de a una por vez.
    let foco = Promise.resolve();
    const conFoco = (fn) => {
      const r = foco.then(fn);
      foco = r.catch(() => {});
      return r;
    };
    const where = typeof donde.windowId === "number" ? { windowId: donde.windowId, ...(typeof donde.index === "number" ? { index: donde.index + 1 } : {}) } : {};
    /**
     * Abre la url en una pestaña nueva en segundo plano, la lee con linkedin.js y la cierra. Una pestaña nueva por
     * página (0.8.3): Chrome frena los temporizadores de una pestaña que lleva 5 minutos oculta, y linkedin.js espera
     * con temporizadores a que LinkedIn dibuje. `aviso`: lo que muestra la página de contactos mientras tanto.
     */
    const read = async (url, name, args, aviso) => {
      if (!(await turno())) throw new Omitido();
      if (aviso) await updateSet(key, aviso);
      const t0 = Date.now();
      const tab = await chrome.tabs.create({ url, active: false, ...where }).catch(() => chrome.tabs.create({ url, active: false }));
      abiertas.add(tab.id);
      try {
        let result = await inLinkedIn(tab.id, name, args);
        if (result.login) throw new UserError(LOGIN_ERROR);
        if (result.timeout) {
          // En segundo plano LinkedIn a veces no termina de dibujar: se muestra la pestaña un momento.
          stats.mostradas = (stats.mostradas || 0) + 1;
          result = await conFoco(async () => {
            await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
            try {
              return await inLinkedIn(tab.id, name, args);
            } finally {
              if (typeof donde.tabId === "number") await chrome.tabs.update(donde.tabId, { active: true }).catch(() => {});
            }
          });
          if (result.login) throw new UserError(LOGIN_ERROR);
        }
        if (result.limit) stats.frenado = true;
        return result;
      } finally {
        abiertas.delete(tab.id);
        await chrome.tabs.remove(tab.id).catch(() => {});
        stats.msPaginas = (stats.msPaginas || 0) + (Date.now() - t0);
      }
    };
    /** Un error de la persona (sin sesión, por ejemplo) corta todo; cualquier otro saltea el paso y se cuenta. */
    const fallo = (id, err) => {
      if (err instanceof UserError && !err.cerrada) return true;
      console.warn("Paso salteado", id, err);
      stats.fallos = (stats.fallos || 0) + 1;
      return false;
    };
    /** Un paso suelto: si ya se hizo, no se repite. */
    const paso = async (id, fn) => {
      if (hecho.has(id) || stats.frenado) return;
      try {
        await fn();
      } catch (err) {
        if (err instanceof Omitido) return;
        if (fallo(id, err)) throw err;
      }
      hecho.add(id);
      await guardar();
    };
    /**
     * Varios pasos de una página cada uno (`{ id, leer, sumar }`): se leen hasta A_LA_VEZ a la vez y lo leído se suma
     * en el orden de la lista, así el resultado es el mismo que leyendo de a una.
     */
    const pasos = async (lista) => {
      const pendientes = lista.filter((x) => !hecho.has(x.id));
      if (!pendientes.length || stats.frenado) return;
      const lugar = limitador(A_LA_VEZ);
      const lecturas = pendientes.map((x) => lugar(() => x.leer()));
      lecturas.forEach((l) => l.catch(() => {}));
      for (const [i, x] of pendientes.entries()) {
        let leido;
        try {
          leido = { r: await lecturas[i] };
        } catch (err) {
          if (err instanceof Omitido) continue;
          if (fallo(x.id, err)) {
            cortada = err;
            for (const id of abiertas) await chrome.tabs.remove(id).catch(() => {});
            await Promise.allSettled(lecturas);
            throw err;
          }
        }
        if (leido) x.sumar(leido.r);
        hecho.add(x.id);
        await guardar();
      }
    };
    try {
      await updateSet(key, { fase: "personas", paso: `Buscando a ${empresa} en LinkedIn…` });
      /** El id de una empresa en LinkedIn: guardado (un mes) o buscándola y abriendo su página. */
      const idDe = async (nombre) => {
        const cached = await cachedCompanyId(nombre);
        if (cached) return cached;
        const found = await read(`https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(nombre)}`, "readCompanySearch", [nombre]);
        if (!found.url || stats.frenado) return null;
        const page = await read(found.url, "readCompanyId");
        if (!(page.id && /^\d+$/.test(page.id))) return null;
        await saveCompanyId(nombre, page.id);
        return page.id;
      };
      await paso("empresa", async () => {
        p.companyId = await idDe(empresa);
      });
      // 0.8.6: la gente de la unidad del puesto puede figurar con otro empleador (xAI para SpaceXSI). Las búsquedas
      // filtran por todos: «Empresa actual» acepta varias empresas.
      const otras = (vacante.empresas_linkedin || []).slice(0, 2);
      if (p.companyId && otras.length) {
        await paso("empresas", async () => {
          const ids = [];
          for (const nombre of otras) {
            const id = await idDe(nombre);
            if (id && id !== p.companyId && !ids.includes(id)) ids.push(id);
          }
          p.companyIds = [p.companyId, ...ids];
        });
      }
      const ids = p.companyIds && p.companyIds.length ? p.companyIds : p.companyId ? [p.companyId] : [];
      const seen = new Set(p.tarjetas.map((t) => t.url));
      await pasos([
        ...p.plan.busquedas.map((b, i) => ({
          id: `b:${i}`,
          leer: () => {
            const url = ids.length && b.urlEmpresa ? conEmpresas(b.urlEmpresa, ids) : b.url;
            return read(url, "readSearch", [], { fase: "personas", paso: (PASOS[b.tipo] || (() => "Buscando en LinkedIn…"))(empresa) });
          },
          sumar: (r) => {
            stats.busquedasPersonas++;
            for (const c of r.cards || []) {
              if (seen.has(c.url)) continue;
              seen.add(c.url);
              p.tarjetas.push({ url: c.url, texto: c.texto, busqueda: b.tipo, ...(p.companyId ? { empresaActual: true } : {}) });
            }
          },
        })),
        ...p.plan.posts.map((ps, i) => ({
          id: `p:${i}`,
          leer: () => read(ps.url, "readPosts", [], { fase: "posts", paso: "Buscando posts recientes sobre la vacante y el equipo…" }),
          sumar: (r) => {
            stats.busquedasPosts++;
            for (const post of r.posts || []) {
              if (p.posts.length < 20 && !p.posts.some((x) => x.texto === post.texto)) p.posts.push(post);
            }
          },
        })),
      ]);
      if (!hecho.has("pre") && p.tarjetas.length) {
        // Sin IA y sin cupo: si falla, se sigue sin abrir perfiles (las fichas salen de las tarjetas).
        await updateSet(key, { fase: "perfiles", paso: "Eligiendo qué perfiles mirar…" });
        try {
          const pre = await api("/api/contactos/v2/preseleccion", { vacante, tarjetas: p.tarjetas.slice(0, 50) });
          p.abrir = pre.abrir || [];
          p.tarjetas = (pre.validas || []).map(({ url, texto, busqueda, empresaActual, soloRrhh }) => ({ url, texto, busqueda, ...(empresaActual ? { empresaActual } : {}), ...(soloRrhh ? { soloRrhh } : {}) }));
        } catch (err) {
          if (err instanceof UserError && err.status === 401) throw err;
          console.warn("Preselección salteada", err);
          stats.fallos = (stats.fallos || 0) + 1;
          p.tarjetas = p.tarjetas.slice(0, 50);
        }
        p.preseleccion = true;
        hecho.add("pre");
        await guardar();
      }
      await pasos(
        p.abrir.map((url, i) => ({
          id: `perfil:${url}`,
          leer: () => read(url, "readProfile", [], { fase: "perfiles", paso: `Leyendo perfiles (${i + 1} de ${p.abrir.length})…` }),
          sumar: (r) => {
            stats.perfiles++;
            // 0.8.7: un perfil que LinkedIn no dibujó ya no pasa callado (en la 0.8.6 no se leía ninguno).
            if (!r.texto) stats.perfilesSinLeer = (stats.perfilesSinLeer || 0) + 1;
            if (r.texto && !p.perfiles.some((x) => x.url === url)) p.perfiles.push({ url, texto: r.texto });
            if (r.comunesUrl) p.comunes[url] = r.comunesUrl;
          },
        })),
      );
      await pasos(
        X()
          .comunesASBuscar(p.tarjetas, p.comunes)
          .map((m) => ({
            id: `comun:${m.url}`,
            leer: () =>
              read(m.url, "readSearch", [], {
                fase: "comunes",
                paso: m.tipo === "contacto_lider" ? "Buscando contactos tuyos que conozcan a quien decide…" : "Buscando contactos tuyos que conozcan a recruiting…",
              }),
            sumar: (r) => {
              stats.busquedasComunes++;
              p.tarjetas = X().sumarComunes(p.tarjetas, r.cards || [], m.tipo, m.de);
            },
          })),
      );
    } finally {
      for (const id of abiertas) await chrome.tabs.remove(id).catch(() => {});
    }
    p.perfiles = p.perfiles.slice(0, 12);
    p.tarjetas = p.tarjetas.slice(0, 82);
    p.listoLinkedIn = true;
    await guardar();
    return p;
  }

  root.MARU_BUSQUEDA = { conEmpresas, UserError, sets, getSet, updateSet, api, loaded, onLoginWall, searchLink, buscar, FASES, CORTADA_MS, LINKEDIN, sleep };
})(typeof self !== "undefined" ? self : globalThis);
