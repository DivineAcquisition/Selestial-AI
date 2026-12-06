import type { Metadata } from "next";

import { DeveloperWebhooks } from "@/components/app/settings/developers/webhooks";
import { SectionPage } from "@/components/app/settings/section-page";

export const metadata: Metadata = { title: "Webhooks" };

export default function Page() {
  return (
    <SectionPage id="developers">
      <DeveloperWebhooks />
    </SectionPage>
  );
}
