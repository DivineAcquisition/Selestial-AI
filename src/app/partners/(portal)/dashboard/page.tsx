"use client";

import { DashboardPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <DashboardPage />
    </PartnerShell>
  );
}
