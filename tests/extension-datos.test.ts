import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

type Field = { id: string; tipo: string; etiqueta: string; opciones?: string[] };
type Datos = Record<string, unknown>;
type Lib = {
  emptyDatos(): Datos;
  normalizeDatos(raw: unknown): Datos & { paises: Record<string, unknown>; eeo: Record<string, unknown> };
  fromExtras(text: string): Datos & { salarioMensual: { monto: string }; disponibilidad: string; otros: string };
  toExtras(raw: unknown): string;
  status(raw: unknown): { ok: boolean; text: string };
  eeoAnswers(fields: Field[], raw: unknown): { id: string; valor: string }[];
};

const ctx: { self?: unknown; MARU_DATOS?: Lib } = {};
ctx.self = ctx;
vm.runInNewContext(readFileSync(new URL("../extension/datos-lib.js", import.meta.url), "utf8"), ctx);
const D = ctx.MARU_DATOS!;

const FULL = {
  paises: {
    US: { nombre: "Estados Unidos", ciudadano: "no", permiso: "no", sponsor: "si", situacion: "Sin permiso de trabajo actual", mudarse: true },
    AR: { nombre: "Argentina", ciudadano: "si", permiso: "si", sponsor: "no", situacion: "Ciudadanía", mudarse: false },
  },
  salarioAnual: { moneda: "USD", monto: "120.000" },
  salarioMensual: { moneda: "", monto: "" },
  disponibilidad: "Con 30 días de preaviso",
  fechaInicio: "2 de febrero de 2027",
  modalidad: ["remoto", "hibrido"],
  fuente: "LinkedIn",
  otros: "Prefiero no mudarme a otra provincia.",
  eeo: { activo: true, genero: "hombre", hispano: "si", veterano: "no", discapacidad: "no" },
};

describe("tus datos para formularios (datos-lib.js)", () => {
  it("el texto para el servidor lleva un dato por línea y los permisos por país, nunca las respuestas de igualdad de oportunidades", () => {
    const text = D.toExtras(FULL);
    expect(text).toContain("Pretensión salarial anual: USD 120.000");
    expect(text).toContain("Disponibilidad: Con 30 días de preaviso");
    expect(text).toContain("Fecha de inicio: 2 de febrero de 2027");
    expect(text).toContain("Modalidad: remoto, híbrido");
    expect(text).toContain("- Estados Unidos: no soy ciudadano; no tengo permiso para trabajar hoy; necesito sponsorship de visa, ahora o más adelante; situación: sin permiso de trabajo actual; me mudaría.");
    expect(text).toContain("- Argentina: soy ciudadano");
    expect(text).toContain("Otros datos: Prefiero no mudarme a otra provincia.");
    expect(text).not.toMatch(/hombre|hispan|veterano|discapacidad|g[eé]nero/i);
  });

  it("los datos de antes (texto libre) pasan a la forma nueva sin perder nada", () => {
    const d = D.fromExtras("Pretensión salarial: USD 3.000 netos por mes\nDisponibilidad: inmediata\nPermiso de trabajo: ciudadano argentino\nTengo auto");
    expect(d.salarioMensual.monto).toBe("USD 3.000 netos por mes");
    expect(d.disponibilidad).toBe("inmediata");
    expect(d.otros).toBe("Permiso de trabajo: ciudadano argentino\nTengo auto");
    expect(D.toExtras(d)).toContain("Pretensión salarial mensual: USD 3.000 netos por mes");
  });

  it("dice qué falta, de a uno o en resumen", () => {
    expect(D.status(FULL)).toEqual({ ok: true, text: "Completos" });
    expect(D.status({ ...FULL, fechaInicio: "" })).toEqual({ ok: false, text: "Falta tu fecha de inicio" });
    expect(D.status(D.emptyDatos()).text).toBe("Faltan tus países y permisos de trabajo y 4 datos más");
  });

  it("descarta valores que no son de la lista", () => {
    const d = D.normalizeDatos({ paises: { US: { ciudadano: "quizás", mudarse: "sí" } }, eeo: { activo: 1, genero: "<script>" }, modalidad: ["remoto", "a la luna"] });
    expect(d.paises.US).toMatchObject({ nombre: "Estados Unidos", ciudadano: "", mudarse: true });
    expect(d.eeo).toEqual({ activo: true });
    expect(d.modalidad).toEqual(["remoto"]);
  });

  describe("igualdad de oportunidades: la extensión elige la opción, sin IA", () => {
    const fields: Field[] = [
      { id: "g", tipo: "seleccion", etiqueta: "Gender", opciones: ["Male", "Female", "Decline To Self Identify"] },
      { id: "h", tipo: "seleccion", etiqueta: "Are you Hispanic/Latino?", opciones: ["Yes", "No", "Decline To Self Identify"] },
      { id: "v", tipo: "opcion_unica", etiqueta: "Veteran Status", opciones: ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"] },
      { id: "d", tipo: "opcion_unica", etiqueta: "Disability Status", opciones: ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"] },
      { id: "r", tipo: "seleccion", etiqueta: "Race", opciones: ["American Indian or Alaskan Native", "Asian", "White", "Two or More Races", "Decline To Self Identify"] },
      { id: "t", tipo: "texto", etiqueta: "Gender pronouns" },
    ];

    it("con lo que guardó la persona y, si no guardó nada, «prefiero no responder»", () => {
      const out = Object.fromEntries(D.eeoAnswers(fields, FULL).map((a) => [a.id, a.valor]));
      expect(out).toEqual({
        g: "Male",
        h: "Yes",
        v: "I am not a protected veteran",
        d: "No, I do not have a disability and have not had one in the past",
        r: "Decline To Self Identify",
      });
    });

    it("apagado (como viene), no toca ninguna", () => {
      expect(D.eeoAnswers(fields, { ...FULL, eeo: { activo: false, genero: "hombre" } })).toEqual([]);
      expect(D.eeoAnswers(fields, D.emptyDatos())).toEqual([]);
    });

    it("sin la opción en el formulario, la deja para la persona", () => {
      const out = D.eeoAnswers([{ id: "g", tipo: "seleccion", etiqueta: "Gender", opciones: ["Woman", "Man"] }], { eeo: { activo: true } });
      expect(out).toEqual([]);
    });
  });
});
