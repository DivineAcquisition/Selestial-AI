"use client";

import { ReferralsPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <ReferralsPage />
    </PartnerShell>
  );
}
