import type { Metadata } from "next";

import { ImportedNotesScreen } from "@/components/app/clients/imported-notes";

export const metadata: Metadata = { title: "What your notes say" };

export default function Page() {
  return <ImportedNotesScreen />;
}
