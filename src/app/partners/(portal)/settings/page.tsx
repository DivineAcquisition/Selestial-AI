"use client";

import { SettingsPage, PartnerShell } from "@/components/partners/portal";

export default function Page() {
  return (
    <PartnerShell needsPartner={true}>
      <SettingsPage />
    </PartnerShell>
  );
}
