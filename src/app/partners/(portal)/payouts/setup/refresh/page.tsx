"use client";

import { PayoutReturnPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <PayoutReturnPage refresh />
    </PartnerShell>
  );
}
