import type { Metadata } from "next";

import { MigrationWorkspace } from "@/components/app/migration/workspace";
import { NeedHelp } from "@/components/app/help/need-help";
import { HelpSuggestion } from "@/components/app/help/suggestion";

export const metadata: Metadata = { title: "Move to Selestial" };

export default function Page() {
  return (
    <>
      <HelpSuggestion place="migration" className="mb-5" />
      <MigrationWorkspace />
      <NeedHelp area="imports" words="An import didn't come through the way you expected?" className="mt-6" />
    </>
  );
}
