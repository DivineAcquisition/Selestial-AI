import type { Metadata } from "next";

import { AssistantsSettings } from "@/components/app/settings/assistants";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "Assistants" };

export default function Page() {
  return (
    <SectionPage id="assistants">
      <AssistantsSettings />
    </SectionPage>
  );
}
