import { describe, expect, it } from "vitest";
import { construirEvidencia } from "@/lib/cv2/evidencia";
import { controlarHechos, evidenciaEsencial, parecido, type RedaccionIA } from "@/lib/cv2/redaccion";
import type { Profile } from "@/lib/schemas";

const HOY = new Date(Date.UTC(2026, 11, 8));

/** Perfil ejecutivo: dirección regional con equipo grande, y antes un puesto de manager en otra empresa. */
const ejecutiva: Profile = {
  nombre: "Laura Gómez", titulo: "VP of Marketing", ubicacion: "Ciudad de México", email: "laura@mail.test", telefono: "", linkedin_url: "", otros_links: [],
  resumen: "", aptitudes: ["Brand strategy", "Paid media", "SQL"], educacion: [], idiomas: [], certificaciones: [],
  experiencia: [
    {
      empresa: "Rappi", cargo: "VP of Marketing", inicio: "03/2021", fin: "actual", ubicacion: "", descripcion: "", fragmentos_incompletos: [],
      logros: [
        "Lideré un equipo de 45 personas con 5 managers en 9 países",
        "Gestioné un presupuesto anual de US$30M en medios",
        "Crecí los usuarios activos 40% en 2 años",
      ],
    },
    {
      empresa: "Mercado Libre", cargo: "Marketing Manager", inicio: "01/2016", fin: "02/2021", ubicacion: "", descripcion: "", fragmentos_incompletos: [],
      logros: ["Bajé el CAC 25% con un modelo de atribución propio", "Lancé el programa de referidos en Brasil"],
    },
    {
      empresa: "Agencia Uno", cargo: "Ejecutiva de cuentas", inicio: "01/2010", fin: "12/2012", ubicacion: "", descripcion: "", fragmentos_incompletos: [],
      logros: ["Atendí cuentas de consumo masivo"],
    },
  ],
};
const career = construirEvidencia(ejecutiva, { hoy: HOY });

const gen = (over: Partial<RedaccionIA> = {}): RedaccionIA => ({
  estrategia: { posicionamiento: "", argumentos: [], conservar: [], paginas: 2, brechas: [] },
  titular: "VP of Marketing",
  resumen: { texto: "Líder de marketing con foco en crecimiento.", evidencias: ["E1.c"] },
  logros_clave: [{ texto: "Crecí los usuarios activos de Rappi 40% en 2 años", evidencias: ["E1.3"] }],
  habilidades: [{ texto: "Paid media", evidencias: ["A2"] }],
  experiencias: [
    { indice: 0, incluir: true, logros: [{ texto: "Dirigí un equipo de 45 personas y 5 managers en 9 países", evidencias: ["E1.1"] }, { texto: "Crecí los usuarios activos 40% en 2 años", evidencias: ["E1.3"] }] },
    { indice: 1, incluir: true, logros: [{ texto: "Reduje el CAC 25% con un modelo de atribución propio", evidencias: ["E2.1"] }] },
    { indice: 2, incluir: false, logros: [] },
  ],
  cambios_clave: [],
  recomendaciones_formulario: [],
  ...over,
});

const run = (g: RedaccionIA, terminosVacante: string[] = []) => controlarHechos(g, ejecutiva, career, { hoy: HOY, terminosVacante });

describe("control de hechos", () => {
  it("un borrador bien citado pasa entero", () => {
    const { generation, control } = run(gen({ estrategia: { posicionamiento: "", argumentos: [], conservar: ["E1.1", "E1.3", "E2.1"], paginas: 2, brechas: [] } }));
    expect(control.quitados).toEqual([]);
    expect(generation.experiencias.map((e) => e.logros.length)).toEqual([3, 1, 0]);
    // El presupuesto es alcance ejecutivo: aunque el borrador no lo puso, vuelve (ver el test de alcance).
    expect(control.repuestos.map((r) => r.evidencia)).toEqual(["E1.2"]);
  });

  it("una cifra de otra empresa se saca, aunque el bullet cite su propia evidencia", () => {
    const { generation, control } = run(
      gen({
        experiencias: [
          { indice: 0, incluir: true, logros: [{ texto: "Bajé el CAC 25% en Rappi", evidencias: ["E1.3"] }, { texto: "Dirigí un equipo de 45 personas", evidencias: ["E1.1"] }] },
          { indice: 1, incluir: true, logros: [{ texto: "Lancé referidos en Brasil", evidencias: ["E1.1"] }] },
          { indice: 2, incluir: false, logros: [] },
        ],
      }),
    );
    expect(control.quitados).toEqual([
      { donde: "experiencias.0.0", texto: "Bajé el CAC 25% en Rappi", motivo: "cifra_de_otra_empresa", detalle: "25%" },
      { donde: "experiencias.1.0", texto: "Lancé referidos en Brasil", motivo: "evidencia_de_otra_experiencia", detalle: "Cita evidencia de otra experiencia (E1.1)" },
    ]);
    // Mercado Libre quedó vacía: vuelven sus logros originales, que son de la fuente.
    expect(generation.experiencias[1].logros).toEqual(["Bajé el CAC 25% con un modelo de atribución propio", "Lancé el programa de referidos en Brasil"]);
  });

  it("una cifra inventada se saca", () => {
    const { control } = run(gen({ logros_clave: [{ texto: "Llevé el NPS a 70% en Rappi", evidencias: ["E1.3"] }] }));
    expect(control.quitados[0]).toMatchObject({ donde: "logros_clave.0", motivo: "cifra_sin_respaldo", detalle: "70%" });
  });

  it("una habilidad de la vacante sin respaldo en el perfil no entra, aunque cite un logro", () => {
    const { generation, control } = run(
      gen({
        habilidades: [
          { texto: "Paid media", evidencias: ["A2"] },
          { texto: "Salesforce Marketing Cloud", evidencias: ["E1.3"] },
          { texto: "Equipos regionales", evidencias: ["E1.1"] },
          { texto: "SQL", evidencias: [] },
        ],
      }),
      ["Salesforce Marketing Cloud", "SQL"],
    );
    expect(generation.habilidades).toEqual(["Paid media", "Equipos regionales", "SQL"]);
    expect(control.quitados).toEqual([{ donde: "habilidades", texto: "Salesforce Marketing Cloud", motivo: "habilidad_sin_respaldo", detalle: "No aparece en tu experiencia ni en tus respuestas" }]);
  });

  it("los años inflados del resumen se sacan con su oración, y el resto queda", () => {
    expect(career.anios.experiencia).toBe(14);
    const { generation, control } = run(gen({ resumen: { texto: "VP de marketing con 20+ años de experiencia. Dirigí equipos en 9 países.", evidencias: ["E1.1"] } }));
    expect(generation.resumen).toBe("Dirigí equipos en 9 países.");
    expect(control.quitados[0]).toMatchObject({ donde: "resumen", motivo: "anios_inflados" });
  });

  it("el titular no sube el nivel por encima de los cargos que tuvo", () => {
    const { generation, control } = run(gen({ titular: "Chief Marketing Officer" }));
    expect(generation.titular).toBe("VP of Marketing");
    expect(control.quitados[0].motivo).toBe("titular_inflado");
    expect(run(gen({ titular: "Marketing Leader | Growth & Brand" })).generation.titular).toBe("Marketing Leader | Growth & Brand");
  });

  it("no repite el mismo logro en dos bullets", () => {
    expect(parecido("Crecí los usuarios activos 40% en 2 años", "Crecí usuarios activos un 40% en 2 años")).toBeGreaterThanOrEqual(0.8);
    const { control } = run(
      gen({
        experiencias: [
          { indice: 0, incluir: true, logros: [{ texto: "Crecí los usuarios activos 40% en 2 años", evidencias: ["E1.3"] }, { texto: "Crecí usuarios activos un 40% en 2 años", evidencias: ["E1.3"] }] },
          { indice: 1, incluir: true, logros: [{ texto: "Reduje el CAC 25%", evidencias: ["E2.1"] }] },
          { indice: 2, incluir: false, logros: [] },
        ],
      }),
    );
    expect(control.quitados.map((q) => q.motivo)).toEqual(["duplicado"]);
  });

  it("al acortar no se pierde el alcance ejecutivo (equipo, gestión de gestores, presupuesto, mercados)", () => {
    expect(evidenciaEsencial(career, null, null)).toEqual(["E1.1", "E1.2"]);
    const corto = gen({
      experiencias: [
        { indice: 0, incluir: true, logros: [{ texto: "Crecí los usuarios activos 40% en 2 años", evidencias: ["E1.3"] }] },
        { indice: 1, incluir: true, logros: [{ texto: "Reduje el CAC 25%", evidencias: ["E2.1"] }] },
        { indice: 2, incluir: false, logros: [] },
      ],
    });
    const { generation, control } = run(corto);
    expect(generation.experiencias[0].logros).toEqual([
      "Crecí los usuarios activos 40% en 2 años",
      "Lideré un equipo de 45 personas con 5 managers en 9 países",
      "Gestioné un presupuesto anual de US$30M en medios",
    ]);
    expect(control.repuestos.map((r) => [r.evidencia, r.motivo])).toEqual([["E1.1", "esencial"], ["E1.2", "esencial"]]);
  });

  it("no saca una experiencia de los últimos 10 años; una muy vieja e irrelevante sí", () => {
    const { generation, control } = run(
      gen({
        experiencias: [
          { indice: 0, incluir: true, logros: [{ texto: "Dirigí un equipo de 45 personas y 5 managers en 9 países", evidencias: ["E1.1"] }] },
          { indice: 1, incluir: false, logros: [] },
          { indice: 2, incluir: false, logros: [] },
        ],
      }),
    );
    expect(generation.experiencias.map((e) => e.incluir)).toEqual([true, true, false]);
    expect(control.repuestos.find((r) => r.motivo === "incluir_reciente")?.texto).toBe("Marketing Manager en Mercado Libre");
  });
});
