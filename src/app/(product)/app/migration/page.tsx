import type { Metadata } from "next";

import { MigrationWorkspace } from "@/components/app/migration/workspace";
import { NeedHelp } from "@/components/app/help/need-help";

export const metadata: Metadata = { title: "Bring your business to Selestial" };

export default function Page() {
  return (
    <>
      <MigrationWorkspace />
      <NeedHelp area="imports" words="An import didn't come through the way you expected?" className="mt-6" />
    </>
  );
}
