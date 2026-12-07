"use client";

import { EarningsPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <EarningsPage />
    </PartnerShell>
  );
}
