import type { Metadata } from "next";

import { TemplateScreen } from "@/components/app/cleaners/template";

export const metadata: Metadata = { title: "Live checklist · Cleaners" };

export default function Page() {
  return <TemplateScreen />;
}
