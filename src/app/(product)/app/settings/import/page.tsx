import type { Metadata } from "next";

import { ImportHub } from "@/components/app/migration/import-hub";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "Import & Migration" };

export default function Page() {
  return (
    <SectionPage id="import">
      <ImportHub />
    </SectionPage>
  );
}
