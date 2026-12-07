"use client";

import { ResourcesPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <ResourcesPage />
    </PartnerShell>
  );
}
