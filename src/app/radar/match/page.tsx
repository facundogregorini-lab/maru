import { redirect } from "next/navigation";

/** Radar › Match ahora es el filtro «Match» de Oportunidades (lista unificada, 03/12/2026). */
export default function RadarMatchPage() {
  redirect("/radar/oportunidades?origen=match");
}
