"use client";

import { ApplicationPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <ApplicationPage />
    </PartnerShell>
  );
}
