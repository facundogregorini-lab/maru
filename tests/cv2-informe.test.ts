import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import DiagnosticoV2, { ResumenV2, consejo } from "@/components/cv/InformeV2";
import type { InformeV2 } from "@/lib/cv2/servidor";

const informe: InformeV2 = {
  estrategia: { posicionamiento: "Líder de growth con equipo a cargo en LATAM.", argumentos: [{ texto: "Bajó el CAC 25% en Mercado Libre", requisitos: ["R1"], evidencias: ["E1.2"] }], conservar: [], paginas: 2, brechas: ["No hay evidencia de B2B SaaS"] },
  cruce: {
    requisitos: [
      { id: "R1", texto: "Paid acquisition", tipo: "obligatorio", peso: 60, estado: "cumple", evidencias: ["E1.2"], transferible: false, reciente: true, confianza: "alta", explicacion: "", pregunta: "" },
      { id: "R2", texto: "Experiencia en fintech regulada", tipo: "obligatorio", peso: 40, estado: "no_demostrado", evidencias: [], transferible: false, reciente: false, confianza: "baja", explicacion: "Nada en la trayectoria lo sugiere.", pregunta: "" },
    ],
    elegibilidad: [{ tipo: "autorizacion_trabajo", texto: "Authorized to work in the US", pais: "US", obligatorio: true, cita: "", estado: "desconocido", explicacion: "" }],
    contradicciones: [],
    encaje: { puntaje: 60, explicacion: "1 de 2 requisitos demostrados y 0 a medias, ponderados por su peso en el puesto." },
    obligatorios: { total: 2, cumplidos: 1, faltan: ["Experiencia en fintech regulada"] },
    riesgo: { nivel: "alto", motivos: ["Obligatorio sin demostrar: Experiencia en fintech regulada"] },
    preguntas: [{ requisito: "R3", pregunta: "¿Trabajaste con equipos de compliance?", peso: 10 }],
  },
  control: { quitados: [{ donde: "resumen", texto: "15+ years in growth", motivo: "anios_inflados", detalle: "" }], repuestos: [], citas: {} },
  anios: { experiencia: 9, liderazgo: 5, gestionDeGestores: 0 },
  calidad: { puntaje: 78, estructura: 100, porRevisor: { ats: 80, recruiter: 70, hiring_manager: 65 }, explicacion: "Estructura 100 (25%) y el promedio de tres revisores (75%)." },
  revisiones: [],
  ciclos: [{ n: 1, antes: 70, despues: 78, aceptado: true, motivo: "mejora", mejoras: [] }],
  evidencias: { "E1.2": { texto: "Bajé el CAC 25%", empresa: "Mercado Libre", periodo: "2021 – actual" } },
};

describe("diagnóstico V2 en pantalla", () => {
  it("muestra encaje, calidad y riesgo por separado, sin presentarlos como nota de ATS ni probabilidad", () => {
    const html = renderToStaticMarkup(createElement(ResumenV2, { informe }));
    expect(html).toContain("Encaje con el puesto");
    expect(html).toContain(">60<");
    expect(html).toContain(">78<");
    expect(html).toContain("Alto");
    expect(html).toContain("no son la nota de un ATS ni la probabilidad de que te llamen");
  });

  it("los obligatorios que faltan, la matriz con evidencia, las preguntas, lo que se sacó y la estrategia", () => {
    const html = renderToStaticMarkup(createElement(DiagnosticoV2, { informe, onPreguntas: () => {} }));
    expect(html).toContain("Mostrás 1 de 2 requisitos obligatorios");
    expect(html).toContain("Experiencia en fintech regulada");
    expect(html).toContain("Mercado Libre: </span>Bajé el CAC 25%");
    expect(html).toContain("No demostrado");
    expect(html).toContain("confirmalo antes de postularte");
    expect(html).toContain("¿Trabajaste con equipos de compliance?");
    expect(html).toContain("Responderlas y rearmar mi CV");
    expect(html).toContain("Revisión 1: la calidad pasó de 70 a 78.");
    expect(html).toContain("«15+ years in growth» (años de más)");
    expect(html).toContain("No hay evidencia de B2B SaaS");
    expect(html).toContain("Líder de growth con equipo a cargo en LATAM.");
  });

  it("el consejo nunca promete una entrevista", () => {
    for (const r of ["bajo", "medio", "alto", null] as const) expect(consejo(r)).not.toMatch(/entrevista|garantiz|seguro que/i);
  });
});
