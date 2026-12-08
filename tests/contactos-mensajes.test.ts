import { describe, expect, it } from "vitest";
import {
  CIERRE_MENSAJE,
  CIERRE_NOTA,
  LISTO_PARA_REFERIR,
  MENSAJE_MAX,
  MENSAJE_MIN,
  NOTA_MAX,
  armarMensaje,
  armarNota,
  cortarPitch,
  elegirIdioma,
  idiomaDeTexto,
  nombreDePila,
} from "@/lib/contactos-mensajes";
import { escribir, idiomaDeContacto, type Vacante } from "@/lib/contactos2";

const LARGO = "Led growth at Mercado Libre (fintech), Fever (global events), Rappi and Globant, scaling paid media to 8 figures across 12 markets with an AI-native stack";

describe("nota de invitación (estructura fija)", () => {
  it("saludo + ya apliqué con el título exacto + pitch + cierre fijo, en inglés", () => {
    const { nota, excede } = armarNota("en", "Brandon McGraw", "Head of Performance Marketing", "Led growth at Mercado Libre & Fever.");
    expect(nota).toBe("Hi Brandon, I just applied for the Head of Performance Marketing role. Led growth at Mercado Libre & Fever. Happy to help with the process however I can.");
    expect(excede).toBe(false);
  });
  it("con un pitch largo se acorta sólo el pitch: nunca el cierre ni el «ya apliqué»", () => {
    for (const idioma of ["en", "es", "pt"] as const) {
      const { nota, excede, pitch } = armarNota(idioma, "Viivi Reinikainen", "Marketing Manager, Tech Partnerships", LARGO);
      expect(nota.length).toBeLessThanOrEqual(NOTA_MAX);
      expect(excede).toBe(false);
      expect(nota.endsWith(CIERRE_NOTA[idioma])).toBe(true);
      expect(nota).toContain(idioma === "en" ? "Marketing Manager, Tech Partnerships role." : "Marketing Manager, Tech Partnerships.");
      expect(pitch.length).toBeLessThan(LARGO.length);
      expect(nota).toContain(pitch);
    }
  });
  it("en español y portugués usa su saludo y su cierre", () => {
    expect(armarNota("es", "Ana López", "Gerente de Growth", "Lideré growth en Mercado Libre.").nota).toBe("Hola Ana, acabo de postularme a Gerente de Growth. Lideré growth en Mercado Libre. Si puedo aportar algo más al proceso, ¡con gusto!");
    expect(armarNota("pt", "João Silva", "Gerente de Growth", "Liderei growth no Mercado Livre.").nota).toMatch(/^Oi João, acabei de me candidatar para Gerente de Growth\. .*conte comigo!$/);
  });
  it("si el título es tan largo que no entra nada, queda sin pitch y avisa", () => {
    const { nota, excede, pitch } = armarNota("en", "Ana", "Senior Manager, Global Strategic Technology Partnerships Marketing and Ecosystem Go-To-Market Programs (EMEA & APAC)", LARGO);
    expect(pitch).toBe("");
    expect(nota.endsWith(CIERRE_NOTA.en)).toBe(true);
    expect(excede).toBe(nota.length > NOTA_MAX);
  });
  it("corta el pitch sin dejarlo roto (casos de ARQ y Anthropic, 08/12/2026)", () => {
    // Antes: «…attribution at Mercado.», «…person team at.» y «Ex-founder (Tucán.».
    expect(cortarPitch("Built incrementality-calibrated attribution at Mercado Libre.", 56)).toBe("Built incrementality-calibrated attribution.");
    expect(cortarPitch("Led growth across 4 regions with a 70+ person team at Fever.", 55)).toBe("Led growth across 4 regions with a 70+ person team.");
    expect(cortarPitch("Ex-founder (Tucán 17x revenue) and partner co-marketing at Fever.", 22)).toBe("Ex-founder.");
    expect(cortarPitch("Lideré growth en Mercado Libre.", 80)).toBe("Lideré growth en Mercado Libre.");
    expect(cortarPitch("Growth at Mercado Libre", 6)).toBe("");
  });
  it("al acortar por partes cierra el paréntesis que queda abierto", () => {
    const { nota, pitch } = armarNota("en", "Parinaz Firozi", "Customer Marketing Lead, Startups Program", "Ex-founder (Tucán, 17x revenue, USD 1.2M raised) who ran partner co-marketing funds at Fever");
    expect(nota.length).toBeLessThanOrEqual(NOTA_MAX);
    expect((pitch.match(/\(/g) || []).length).toBe((pitch.match(/\)/g) || []).length);
    expect(pitch).not.toMatch(/\b(at|with|in|of|the)\.$/);
  });
  it("saluda con el nombre de pila", () => {
    expect(nombreDePila("Saqib M.")).toBe("Saqib");
    expect(nombreDePila("Dra. Ana López, MBA")).toBe("Ana");
  });
});

describe("mensaje para cuando acepte", () => {
  const cuerpo = "At Mercado Libre I scaled paid acquisition to 3x new buyers in 18 months while cutting CAC 25%. Your team's push into ChatGPT's consumer growth is exactly the problem I've been solving, and we share Ana Ruiz as a contact.";
  it("cuerpo + cierre fijo, entre 400 y 700 caracteres", () => {
    const m = armarMensaje("en", "Micah Moreau", cuerpo);
    expect(m.startsWith("Hi Micah,\n\n")).toBe(true);
    expect(m.endsWith(CIERRE_MENSAJE.en)).toBe(true);
    expect(m.length).toBeGreaterThanOrEqual(MENSAJE_MIN);
    expect(m.length).toBeLessThanOrEqual(MENSAJE_MAX);
  });
  it("si se pasa, recorta el cuerpo por oraciones y deja el cierre entero", () => {
    const m = armarMensaje("es", "Ana", `${"Lideré growth en Mercado Libre con 3x de compradores nuevos. ".repeat(12)}`);
    expect(m.length).toBeLessThanOrEqual(MENSAJE_MAX);
    expect(m.endsWith(CIERRE_MENSAJE.es)).toBe(true);
  });
  it("al 1.er grado le pide el referral con el resumen de 3 líneas + CV antes del cierre", () => {
    const m = armarMensaje("en", "Taylor Knaack", "Would you be open to referring me for the Head of Performance Marketing role? " + cuerpo, { referir: true });
    expect(m).toContain(`${LISTO_PARA_REFERIR.en} ${CIERRE_MENSAJE.en}`);
    expect(m.length).toBeLessThanOrEqual(MENSAJE_MAX);
  });
  it("los cierres son neutros en género", () => {
    for (const t of [...Object.values(CIERRE_NOTA), ...Object.values(CIERRE_MENSAJE)]) expect(t).not.toMatch(/encantad[oa]|contento|contenta|obrigad[oa]/i);
  });
});

describe("idioma por destinatario", () => {
  it("detecta el idioma del titular", () => {
    expect(idiomaDeTexto("Talent Acquisition Partner at OpenAI | Hiring GTM")).toBe("en");
    expect(idiomaDeTexto("Reclutadora de talento tech para equipos de producto")).toBe("es");
    expect(idiomaDeTexto("Recrutadora de talentos na equipe de vendas")).toBe("pt");
  });

  const vacante = (v: Partial<Vacante>): Pick<Vacante, "idioma_vacante" | "pais_empresa"> => ({ idioma_vacante: "en", pais_empresa: "Estados Unidos", ...v });
  const card = (texto: string) => ({ texto });

  it("D1 · OpenAI: todas en inglés con el cierre en inglés y ≤200", () => {
    const v = vacante({});
    const cards = [
      "Brandon McGraw · 2.º · Interim CMO, Consumer & Hardware at OpenAI · San Francisco, CA · Conectar",
      "Micah Moreau · 2.º · Growth Marketing Lead at OpenAI · San Francisco Bay Area · Conectar",
      "Viivi Reinikainen · 3.er+ · Executive Recruiting at OpenAI · London, England · Seguir",
    ];
    for (const t of cards) {
      const idioma = idiomaDeContacto(card(t), "", v);
      expect(idioma).toEqual({ idioma: "en" });
      const out = escribir(t.split(" · ")[0], "Head of Performance Marketing", LARGO, "x", idioma);
      expect(out.nota.length).toBeLessThanOrEqual(NOTA_MAX);
      expect(out.nota.endsWith(CIERRE_NOTA.en)).toBe(true);
    }
  });

  it("D2 · vacante en español de una empresa argentina: voseo y cierre en español", () => {
    const v = vacante({ idioma_vacante: "es", pais_empresa: "Argentina" });
    const idioma = idiomaDeContacto(card("Lucía Pérez · 2.º · Head of Growth en Ualá · Buenos Aires, Argentina · Conectar"), "", v);
    expect(idioma).toEqual({ idioma: "es", variante: "voseo" });
    // Aunque tenga el perfil en inglés y viva afuera, la vacante en español manda.
    expect(idiomaDeContacto(card("Tom Reed · 2.º · VP Marketing at Ualá · Miami, FL · Conectar"), "", v).idioma).toBe("es");
    const out = escribir("Lucía Pérez", "Gerente de Performance", "Lideré growth en Mercado Libre.", "x", idioma);
    expect(out.nota.endsWith(CIERRE_NOTA.es)).toBe(true);
    expect(out.mensaje.endsWith(CIERRE_MENSAJE.es)).toBe(true);
  });

  it("empresa argentina con aviso en inglés: español, salvo quien está afuera con perfil en inglés", () => {
    const v = vacante({ idioma_vacante: "en", pais_empresa: "Argentina" });
    expect(idiomaDeContacto(card("Martín Gómez · 2.º · Growth Lead at Mercado Libre · Buenos Aires · Conectar"), "", v)).toEqual({ idioma: "es", variante: "voseo" });
    expect(idiomaDeContacto(card("Jane Doe · 2.º · Head of Growth at Mercado Libre · Austin, Texas · Conectar"), "", v)).toEqual({ idioma: "en" });
  });

  it("D3 · empresa de EE. UU. con recruiter en Buenos Aires y perfil en español: esa persona en español, el resto en inglés", () => {
    const v = vacante({});
    const recruiter = idiomaDeContacto(card("Sofía Díaz · 2.º · Reclutadora de talento tech en Stripe · Buenos Aires, Argentina · Conectar"), "", v);
    expect(recruiter).toEqual({ idioma: "es", variante: "voseo" });
    // En Buenos Aires pero con el perfil en inglés: inglés.
    expect(idiomaDeContacto(card("Pablo Ruiz · 2.º · Technical Recruiter at Stripe | Hiring for the GTM team · Buenos Aires, Argentina · Conectar"), "", v)).toEqual({ idioma: "en" });
    expect(idiomaDeContacto(card("Kim Lee · 2.º · Head of Growth Marketing at Stripe · San Francisco, CA · Conectar"), "", v)).toEqual({ idioma: "en" });
    // El acerca de del perfil leído también cuenta.
    const perfil = "Pablo Ruiz\nRecruiter @ Stripe\nCiudad de Buenos Aires, Argentina\n## Acerca de\nSoy reclutador y ayudo a los equipos de ventas a crecer en la región con talento de primer nivel.";
    expect(idiomaDeContacto(card("Pablo Ruiz · 2.º · Recruiter @ Stripe · Conectar"), perfil, v)).toEqual({ idioma: "es", variante: "voseo" });
  });

  it("D4 · empresa española: español peninsular", () => {
    const v = vacante({ idioma_vacante: "en", pais_empresa: "España" });
    expect(idiomaDeContacto(card("Carmen Ruiz · 2.º · Directora de Marketing en Fever · Madrid, España · Conectar"), "", v)).toEqual({ idioma: "es", variante: "peninsular" });
    expect(elegirIdioma({ idiomaVacante: "es", paisEmpresa: "España", ubicacion: "", textoPerfil: "" })).toEqual({ idioma: "es", variante: "peninsular" });
  });

  it("resto de Latinoamérica: tú neutro; Brasil: portugués", () => {
    expect(elegirIdioma({ idiomaVacante: "es", paisEmpresa: "México", ubicacion: "Ciudad de México", textoPerfil: "" })).toEqual({ idioma: "es", variante: "tu" });
    expect(elegirIdioma({ idiomaVacante: "en", paisEmpresa: "Brasil", ubicacion: "São Paulo, Brasil", textoPerfil: "" })).toEqual({ idioma: "pt" });
  });
});
