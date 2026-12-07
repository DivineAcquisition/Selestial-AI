import type { Metadata } from "next";

import { AppProviders } from "@/components/app/providers";

/** The signed-in partner portal: never indexed, never cached by a shared cache (src/proxy.ts). */
export const metadata: Metadata = { title: "Selestial Partners", robots: { index: false, follow: false } };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <AppProviders>{children}</AppProviders>;
}
