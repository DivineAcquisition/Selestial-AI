"use client";

import { OnboardingPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={false}>
      <OnboardingPage />
    </PartnerShell>
  );
}
