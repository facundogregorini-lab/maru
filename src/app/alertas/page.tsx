import type { Metadata } from "next";
import AppShell from "@/components/app/AppShell";
import AlertsHub from "@/components/alertas/AlertsHub";

export const metadata: Metadata = {
  title: "Alertas · Maru",
  description: "Las búsquedas nuevas de Match y de tu Radar en un solo lugar, y qué te avisamos y cuándo.",
  robots: { index: false, follow: false },
};

export default function AlertasPage() {
  return (
    <AppShell title="Alertas">
      <AlertsHub />
    </AppShell>
  );
}
