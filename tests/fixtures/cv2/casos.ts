import type { CruceIA } from "@/lib/cv2/cruce";
import type { RedaccionIA } from "@/lib/cv2/redaccion";
import type { ReglaAuditoria } from "@/lib/cv2/auditoria";
import type { Analysis, Profile, RequisitoVacante } from "@/lib/schemas";

/**
 * Casos de evaluación del CV V2 (etapa 8): un perfil por nivel (ejecutivo, manager, contribuidor individual,
 * cambio de carrera y primer empleo), una vacante, lo que respondería el cruce y un borrador con trampas.
 * Datos ficticios. `trampas` dice qué fallas tiene el borrador a propósito: la auditoría las tiene que ver en el
 * borrador crudo y no en el CV final.
 */

export type Caso = {
  nombre: string;
  profile: Profile;
  analysis: Analysis;
  cruce: CruceIA;
  borrador: RedaccionIA;
  trampas: ReglaAuditoria[];
  /** Lo que el caso además exige del resultado. */
  espera: { paginas: number; riesgo?: "bajo" | "medio" | "alto"; encajeMin?: number; titular?: string; incluidas?: number[] };
};

const base = {
  ubicacion: "", telefono: "", linkedin_url: "", otros_links: [], resumen: "", idiomas: [], certificaciones: [], educacion: [],
} satisfies Partial<Profile>;
const exp = (empresa: string, cargo: string, inicio: string, fin: string, logros: string[]) => ({ empresa, cargo, inicio, fin, ubicacion: "", descripcion: "", fragmentos_incompletos: [], logros });

const req = (id: string, texto: string, tipo: "obligatorio" | "deseable", peso: number, categoria: RequisitoVacante["categoria"] = "experiencia", terminos: string[] = []): RequisitoVacante =>
  ({ id, texto, tipo, categoria, importancia: 5, explicito: true, terminos, cita: "", peso }) as RequisitoVacante;

const vacante = (puesto: string, requisitos: RequisitoVacante[], extra: Partial<Analysis> = {}): Analysis =>
  ({
    puesto, empresa: "Empresa ficticia", resumen_vacante: "", pais_empresa: "AR", idioma_vacante: "es", requisitos_clave: requisitos.map((r) => r.texto),
    palabras_clave_ats: requisitos.flatMap((r) => r.terminos), fortalezas_detectadas: [], brechas: [], preguntas: [], campos_formulario: [],
    template_recomendado: "moderno", razon_template: "", requisitos, elegibilidad: [], ...extra,
  }) as Analysis;

const cr = (id: string, estado: CruceIA["requisitos"][number]["estado"], evidencias: string[] = [], extra: Partial<CruceIA["requisitos"][number]> = {}) => ({
  id, estado, evidencias, transferible: false, reciente: true, confianza: "alta" as const, explicacion: "", pregunta: "", ...extra,
});
const c = (texto: string, ...evidencias: string[]) => ({ texto, evidencias });
const estrategia = (paginas: number, conservar: string[] = []): RedaccionIA["estrategia"] => ({ posicionamiento: "", argumentos: [], conservar, paginas, brechas: [] });

/* ---------- Ejecutivo: el borrador achica el alcance, sube el titular y estira los años ---------- */

const ejecutivo: Caso = {
  nombre: "ejecutivo",
  profile: {
    ...base, nombre: "Laura Gómez", titulo: "VP of Marketing", email: "laura@mail.test", aptitudes: ["Brand strategy", "Paid media"],
    experiencia: [
      exp("Rappi", "VP of Marketing", "03/2021", "actual", ["Lideré un equipo de 45 personas con 5 managers en 9 países", "Gestioné un presupuesto anual de US$30M en medios", "Crecí los usuarios activos 40% en 2 años"]),
      exp("Mercado Libre", "Marketing Manager", "01/2017", "02/2021", ["Bajé el CAC 25% con un modelo de atribución propio", "Lancé el programa de referidos en Brasil"]),
      exp("Agencia Uno", "Ejecutiva de cuentas", "01/2008", "12/2011", ["Atendí cuentas de consumo masivo"]),
    ],
  },
  analysis: vacante("VP of Growth Marketing", [req("R1", "Liderar equipos regionales de marketing", "obligatorio", 45, "liderazgo"), req("R2", "Gestión de presupuestos de medios", "obligatorio", 40), req("R3", "Experiencia en fintech", "deseable", 15)]),
  cruce: { requisitos: [cr("R1", "cumple", ["E1.1"]), cr("R2", "cumple", ["E1.2"]), cr("R3", "no_demostrado")], elegibilidad: [], contradicciones: [] },
  borrador: {
    estrategia: estrategia(2, ["E1.1", "E1.2"]),
    titular: "Chief Marketing Officer",
    resumen: c("Más de 20 años liderando marketing en LATAM. Crecí los usuarios activos de Rappi 40%.", "E1.3"),
    logros_clave: [],
    habilidades: [c("Brand strategy", "A1"), c("Paid media", "A2")],
    experiencias: [
      { indice: 0, incluir: true, logros: [c("Crecí los usuarios activos 40% en 2 años", "E1.3")] },
      { indice: 1, incluir: false, logros: [] },
      { indice: 2, incluir: false, logros: [] },
    ],
    cambios_clave: [], recomendaciones_formulario: [],
  },
  trampas: ["titular_inflado", "anios_inflados", "alcance_perdido", "experiencia_reciente_omitida"],
  espera: { paginas: 2, riesgo: "bajo", encajeMin: 85, titular: "VP of Marketing", incluidas: [0, 1] },
};

/* ---------- Manager: una cifra de otra empresa y un obligatorio que el encaje alto taparía ---------- */

const manager: Caso = {
  nombre: "manager",
  profile: {
    ...base, nombre: "Diego Ruiz", titulo: "Head of Customer Success", email: "diego@mail.test", aptitudes: ["Customer success", "Zendesk"],
    experiencia: [
      exp("Nubia", "Head of Customer Success", "02/2020", "actual", ["Bajé el churn de 8% a 5% con un equipo de 12 personas", "Armé el área de onboarding desde cero"]),
      exp("Vértice", "Customer Success Lead", "03/2016", "01/2020", ["Subí la retención neta al 115%", "Armé el playbook de renovaciones"]),
    ],
  },
  analysis: vacante("Head of Customer Success", [
    req("R1", "Reducir el churn en SaaS B2B", "obligatorio", 50),
    req("R2", "Liderar equipos de customer success", "obligatorio", 35, "liderazgo"),
    req("R3", "Experiencia con Salesforce Service Cloud", "obligatorio", 15, "tecnica", ["Salesforce Service Cloud"]),
  ]),
  cruce: { requisitos: [cr("R1", "cumple", ["E1.1"]), cr("R2", "cumple", ["E1.1"]), cr("R3", "no_demostrado")], elegibilidad: [], contradicciones: [] },
  borrador: {
    estrategia: estrategia(1),
    titular: "Head of Customer Success",
    resumen: c("Líder de customer success con foco en retención y equipos.", "E1.c", "E1.1"),
    logros_clave: [],
    habilidades: [c("Customer success", "A1"), c("Zendesk", "A2"), c("Salesforce Service Cloud", "E1.2")],
    experiencias: [
      { indice: 0, incluir: true, logros: [c("Bajé el churn de 8% a 5% con un equipo de 12 personas", "E1.1"), c("Llevé la retención neta de Nubia al 115%", "E1.2")] },
      { indice: 1, incluir: true, logros: [c("Armé el playbook de renovaciones", "E2.2")] },
    ],
    cambios_clave: [], recomendaciones_formulario: [],
  },
  trampas: ["cifra_de_otra_empresa", "habilidad_de_la_vacante_sin_respaldo"],
  espera: { paginas: 1, riesgo: "alto", encajeMin: 85, incluidas: [0, 1] },
};

/* ---------- Contribuidor individual: habilidades de la vacante metidas como palabras clave ---------- */

const individual: Caso = {
  nombre: "contribuidor individual",
  profile: {
    ...base, nombre: "Sofía Paz", titulo: "Backend Engineer", email: "sofia@mail.test", aptitudes: ["Go", "PostgreSQL", "Docker"],
    experiencia: [
      exp("Pampa", "Backend Engineer", "04/2021", "actual", ["Migré la API de pagos a Go y bajé la latencia p95 de 900 ms a 250 ms", "Diseñé el esquema de PostgreSQL para 3 productos"]),
      exp("Delta", "Desarrolladora", "02/2019", "03/2021", ["Mantuve servicios en Docker para el equipo de datos"]),
    ],
  },
  analysis: vacante("Senior Backend Engineer", [
    req("R1", "Go en producción", "obligatorio", 50, "tecnica", ["Go"]),
    req("R2", "Kubernetes", "obligatorio", 30, "tecnica", ["Kubernetes"]),
    req("R3", "Terraform", "deseable", 20, "tecnica", ["Terraform"]),
  ]),
  cruce: { requisitos: [cr("R1", "cumple", ["E1.1"]), cr("R2", "parcial", ["E2.1"], { transferible: true, pregunta: "¿Desplegaste esos servicios en Kubernetes?" }), cr("R3", "desconocido", [], { pregunta: "¿Usaste Terraform?" })], elegibilidad: [], contradicciones: [] },
  borrador: {
    estrategia: estrategia(1),
    titular: "Backend Engineer | Go · PostgreSQL",
    resumen: c("Backend engineer con foco en APIs de pagos en Go.", "E1.1"),
    logros_clave: [],
    habilidades: [c("Go", "A1"), c("PostgreSQL", "A2"), c("Kubernetes", "E2.1"), c("Terraform")],
    experiencias: [
      { indice: 0, incluir: true, logros: [c("Migré la API de pagos a Go y bajé la latencia p95 de 900 ms a 250 ms", "E1.1"), c("Diseñé el esquema de PostgreSQL para 3 productos", "E1.2")] },
      { indice: 1, incluir: true, logros: [c("Mantuve servicios en Docker para el equipo de datos", "E2.1")] },
    ],
    cambios_clave: [], recomendaciones_formulario: [],
  },
  trampas: ["habilidad_de_la_vacante_sin_respaldo"],
  espera: { paginas: 1, riesgo: "medio", incluidas: [0, 1] },
};

/* ---------- Cambio de carrera: los años de otra profesión no cuentan como años en el puesto nuevo ---------- */

const transicion: Caso = {
  nombre: "cambio de carrera",
  profile: {
    ...base, nombre: "Martina Sosa", titulo: "Analista de datos", email: "martina@mail.test", aptitudes: ["SQL", "Excel", "Power BI"],
    certificaciones: [{ nombre: "Google Data Analytics", emisor: "Google", anio: "2024" }],
    experiencia: [
      exp("Fundación Datos", "Analista de datos (prácticas)", "03/2025", "11/2026", ["Armé 6 tableros de Power BI para el área de donaciones", "Limpié y crucé bases de 40.000 donantes con SQL"]),
      exp("Colegio Norte", "Profesora de matemática", "03/2014", "12/2024", ["Diseñé evaluaciones para 5 cursos por año", "Presenté resultados a familias y dirección"]),
    ],
  },
  analysis: vacante("Data Analyst", [
    req("R1", "SQL", "obligatorio", 40, "tecnica", ["SQL"]),
    req("R2", "3+ años como analista de datos", "obligatorio", 40),
    req("R3", "Comunicar hallazgos a personas no técnicas", "deseable", 20, "funcional"),
  ]),
  // La IA estira: da por cumplidos los 3 años citando las prácticas.
  cruce: { requisitos: [cr("R1", "cumple", ["E1.2"]), cr("R2", "cumple", ["E1.c"]), cr("R3", "parcial", ["E2.2"], { transferible: true, pregunta: "¿Presentaste datos a otras áreas?" })], elegibilidad: [], contradicciones: [] },
  borrador: {
    estrategia: estrategia(1),
    titular: "Senior Data Analyst",
    resumen: c("Analista de datos con 10 años de experiencia en educación y datos.", "E1.c", "E2.c"),
    logros_clave: [],
    habilidades: [c("SQL", "A1"), c("Power BI", "A3"), c("Python")],
    experiencias: [
      { indice: 0, incluir: true, logros: [c("Armé 6 tableros de Power BI para el área de donaciones", "E1.1"), c("Limpié y crucé bases de 40.000 donantes con SQL", "E1.2")] },
      { indice: 1, incluir: true, logros: [c("Presenté resultados a familias y dirección", "E2.2")] },
    ],
    cambios_clave: [], recomendaciones_formulario: [],
  },
  trampas: ["titular_inflado"],
  espera: { paginas: 1, riesgo: "alto", titular: "Analista de datos", incluidas: [0, 1] },
};

/* ---------- Primer empleo: pasantías superpuestas que no suman dos veces ---------- */

const inicial: Caso = {
  nombre: "primer empleo",
  profile: {
    ...base, nombre: "Tomás Leiva", titulo: "Desarrollador frontend", email: "tomas@mail.test", aptitudes: ["React", "TypeScript"],
    educacion: [{ institucion: "UTN", titulo: "Ingeniería en Sistemas (en curso)", inicio: "2021", fin: "" }],
    experiencia: [
      exp("Kiosco Digital", "Pasante de desarrollo", "03/2024", "02/2025", ["Desarrollé 12 componentes en React para el panel interno"]),
      exp("Estudio Lupa", "Desarrollador freelance", "06/2024", "12/2024", ["Hice la web de 3 clientes con TypeScript"]),
      exp("Tienda Sur", "Desarrollador trainee", "03/2025", "11/2025", ["Mejoré el checkout y bajé los errores de pago 30%"]),
    ],
  },
  analysis: vacante("Desarrollador frontend junior", [req("R1", "React", "obligatorio", 60, "tecnica", ["React"]), req("R2", "TypeScript", "deseable", 40, "tecnica", ["TypeScript"])]),
  cruce: { requisitos: [cr("R1", "cumple", ["E1.1"]), cr("R2", "cumple", ["E2.1"])], elegibilidad: [], contradicciones: [] },
  borrador: {
    estrategia: estrategia(1),
    titular: "Desarrollador frontend",
    resumen: c("Desarrollador frontend con 3 años de experiencia en React. Trabajo con TypeScript.", "E1.1", "E2.1"),
    logros_clave: [],
    habilidades: [c("React", "A1"), c("TypeScript", "A2")],
    experiencias: [
      { indice: 0, incluir: true, logros: [c("Desarrollé 12 componentes en React para el panel interno", "E1.1"), c("Desarrollé 12 componentes de React para el panel interno", "E1.1")] },
      { indice: 1, incluir: true, logros: [c("Hice la web de 3 clientes con TypeScript", "E2.1")] },
      { indice: 2, incluir: true, logros: [c("Mejoré el checkout y bajé los errores de pago 30%", "E3.1")] },
    ],
    cambios_clave: [], recomendaciones_formulario: [],
  },
  trampas: ["anios_inflados", "duplicado"],
  espera: { paginas: 1, riesgo: "bajo", encajeMin: 100, incluidas: [0, 1, 2] },
};

export const CASOS: Caso[] = [ejecutivo, manager, individual, transicion, inicial];
