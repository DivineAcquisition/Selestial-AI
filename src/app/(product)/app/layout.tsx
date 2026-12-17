import type { Metadata } from "next";

import { AppGate } from "@/components/app/gate";
import { ThemePreferences } from "@/components/theme/preferences";

export const metadata: Metadata = { title: { default: "Overview", template: "%s · Selestial" } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* The root layout's script sets the saved theme before the first paint; this keeps it after that. */}
      <ThemePreferences />
      <AppGate>{children}</AppGate>
    </>
  );
}
