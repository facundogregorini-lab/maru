import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import CvPaper from "@/components/cv/CvPaper";
import { TEMPLATES, resolveTheme } from "@/components/cv/themes";
import { SESSION_COOKIE, createSessionToken } from "@/lib/auth";
import { buildCvDoc } from "@/lib/cv";
import { normalizarPdf, textoDePdf, validarTextoPdf } from "@/lib/cv2/pdf";
import type { CvDoc, Profile } from "@/lib/schemas";
import { context, sampleCv } from "./fixtures/cv/sample";

const CHROME = ["/opt/pw-browsers/chromium", "/opt/pw-browsers/chromium-1194/chrome-linux/chrome"].find((p) => existsSync(p));

/** Un CV de dos páginas: tres experiencias, acentos, símbolos y logros largos. */
const ejecutiva: Profile = {
  nombre: "Laura Gómez Ñúñez", titulo: "VP of Marketing", ubicacion: "Ciudad de México", email: "laura@mail.test", telefono: "+52 55 1234 5678", linkedin_url: "linkedin.com/in/laura-test", otros_links: [],
  resumen: "", aptitudes: ["Brand strategy", "Paid media", "SQL", "Atribución multicanal"],
  educacion: [{ institucion: "ITAM", titulo: "Lic. en Administración", inicio: "2005", fin: "2009" }],
  idiomas: [{ idioma: "Español", nivel: "Nativo" }, { idioma: "Inglés", nivel: "C1" }],
  certificaciones: [{ nombre: "Google Ads Search", emisor: "Google", anio: "2022" }],
  experiencia: [
    { empresa: "Rappi", cargo: "VP of Marketing", inicio: "03/2021", fin: "actual", ubicacion: "CDMX", descripcion: "", fragmentos_incompletos: [], logros: Array.from({ length: 8 }, (_, i) => `Lideré la iniciativa ${i + 1} de eficiencia en medios: bajé el CAC 25% y sumé US$30M en ventas incrementales con un equipo de 45 personas en 9 países (fiﬁ, «comillas», 50/50).`) },
    { empresa: "Mercado Libre", cargo: "Marketing Manager", inicio: "01/2016", fin: "02/2021", ubicacion: "Buenos Aires", descripcion: "", fragmentos_incompletos: [], logros: Array.from({ length: 7 }, (_, i) => `Proyecto ${i + 1}: modelo de atribución propio que redujo el costo por adquisición en Brasil y México, coordinando producto, datos y finanzas.`) },
    { empresa: "Agencia Uno", cargo: "Ejecutiva de cuentas", inicio: "01/2010", fin: "12/2015", ubicacion: "", descripcion: "", fragmentos_incompletos: [], logros: ["Atendí cuentas de consumo masivo con presupuestos de US$2M."] },
  ],
};
const gen = {
  titular: "VP of Marketing | Growth & Brand",
  resumen: "Líder de marketing con 15 años en consumo masivo y tecnología. Dirigí equipos regionales y presupuestos de medios de más de US$30M.",
  logros_clave: ["Bajé el CAC 25% en Rappi con un equipo de 45 personas."],
  habilidades: ejecutiva.aptitudes,
  experiencias: ejecutiva.experiencia.map((e, indice) => ({ indice, incluir: true, logros: e.logros })),
  cambios_clave: [],
  recomendaciones_formulario: [],
};

let POST: (r: Request) => Promise<Response>;
beforeAll(async () => {
  if (!CHROME) return;
  vi.resetModules();
  vi.stubEnv("CHROME_PATH", CHROME);
  ({ POST } = await import("@/app/api/export/pdf/route"));
});
afterAll(() => vi.unstubAllEnvs());

async function imprimir(doc: CvDoc, extra: Record<string, unknown> = {}) {
  const html = renderToStaticMarkup(createElement(CvPaper, { doc, mode: "export" }));
  const res = await POST(new Request("http://test/api/export/pdf", { method: "POST", body: JSON.stringify({ html, padY: resolveTheme(doc).padY, ...extra }), headers: { cookie: `${SESSION_COOKIE}=${createSessionToken("qc@mail.test")}` } }));
  expect(res.status).toBe(200);
  return { ...(await textoDePdf(new Uint8Array(await res.arrayBuffer()))), check: res.headers.get("X-Maru-Pdf-Check") };
}

describe("PDF real del CV", () => {
  it.skipIf(!CHROME)("el CV simple: todo el texto, en orden y sin glifos rotos", async () => {
    const doc = sampleCv();
    const { texto, paginas, check } = await imprimir(doc);
    expect(validarTextoPdf(texto, doc, { paginas })).toMatchObject({ ok: true, cobertura: 1, paginas: 1 });
    expect(check).toBeNull(); // sin el CV como datos (la carta, la extensión) no se valida
  }, 30_000);

  it.skipIf(!CHROME)("la ruta valida el PDF cuando recibe el CV y deja un log sin contenido", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const doc = sampleCv();
    const { check } = await imprimir(doc, { doc, paginas: 1 });
    expect(check).toBe("ok; paginas=1");
    const linea = log.mock.calls.find((c) => c[0] === "MARU_PDF_CHECK")?.[1] as string;
    expect(JSON.parse(linea)).toMatchObject({ ok: true, cobertura: 1, faltan: 0, paginas: 1 });
    expect(linea).not.toContain("Ana");
    log.mockRestore();
    // Un CV que no coincide con el HTML impreso: falla, pero el PDF se entrega igual.
    const otro = { ...doc, experiencia: [{ ...doc.experiencia[0], bullets: [{ id: "x", text: "Un logro que no está en el PDF impreso" }] }] };
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect((await imprimir(doc, { doc: otro })).check).toMatch(/^falla; cobertura=0\.\d+/);
    vi.restoreAllMocks();
  }, 30_000);

  it.skipIf(!CHROME)("en todos los templates, un CV de dos páginas sale entero y legible", async () => {
    const malos: string[] = [];
    for (const t of TEMPLATES) {
      const doc = { ...buildCvDoc(ejecutiva, gen, { ...context, idioma: "es" }), template: t.id };
      const { texto, paginas } = await imprimir(doc);
      const v = validarTextoPdf(texto, doc, { paginas });
      if (!v.ok) malos.push(`${t.id}: ${v.problemas.join("; ")} ${v.faltan.slice(0, 2).join(" | ")}`);
      expect(paginas).toBeGreaterThanOrEqual(2);
    }
    expect(malos).toEqual([]);
  }, 180_000);
});

describe("validar el texto de un PDF", () => {
  const doc = buildCvDoc(ejecutiva, gen, { ...context, idioma: "es" });
  // El texto "ideal": cada campo del CV, en orden, con los cortes y mayúsculas que meten los templates.
  const ideal = [doc.nombre.toUpperCase(), doc.titular, "laura@mail.test · +52 55 1234 5678 · Ciudad de México · linkedin.com/in/laura-test", "P E R F I L", doc.resumen,
    ...doc.logrosClave.map((b) => b.text), ...doc.experiencia.flatMap((e) => [`${e.cargo} · ${e.empresa} ${e.periodo}`, e.ubicacion, ...e.bullets.map((b) => `• ${b.text}`)]),
    ...doc.educacion.flatMap((e) => [e.titulo, e.institucion, e.periodo]), doc.habilidades, doc.idiomas, ...doc.certificaciones.map((c) => c.text)].join("\n");

  it("no importan mayúsculas, espaciado de letras, cortes de línea con guion ni ligaduras", () => {
    expect(normalizarPdf("Atri-\nbución ﬁnal  P E R F I L")).toBe("atribuciónfinalperfil");
    expect(validarTextoPdf(ideal, doc, { paginas: 2 })).toMatchObject({ ok: true, cobertura: 1, glifosRotos: 0, ordenOk: true });
  });

  it("detecta un logro que no llegó al PDF", () => {
    const sin = ideal.replace(doc.experiencia[1].bullets[2].text, "");
    const v = validarTextoPdf(sin, doc);
    expect(v.ok).toBe(false);
    expect(v.faltan).toEqual([doc.experiencia[1].bullets[2].text]);
  });

  it("detecta glifos rotos (fuente sin mapa de caracteres)", () => {
    const v = validarTextoPdf(`${ideal}\n�`, doc);
    expect(v).toMatchObject({ ok: false, glifosRotos: 2 });
  });

  it("detecta experiencias mezcladas (dos columnas o cajas flotantes)", () => {
    const [a, b] = doc.experiencia;
    const mezclado = ideal.replace(a.bullets[0].text, "§").replace(b.bullets[0].text, a.bullets[0].text).replace("§", b.bullets[0].text);
    expect(validarTextoPdf(mezclado, doc)).toMatchObject({ ok: false, ordenOk: false, cobertura: 1 });
  });

  it("avisa si tiene más páginas que las que pidió la estrategia, sin invalidar el archivo", () => {
    const v = validarTextoPdf(ideal, doc, { paginas: 3, paginasEsperadas: 2 });
    expect(v.ok).toBe(true);
    expect(v.problemas).toEqual(["Tiene 3 páginas y la estrategia pedía 2"]);
  });
});
