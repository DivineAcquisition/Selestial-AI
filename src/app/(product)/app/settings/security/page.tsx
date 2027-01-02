import type { Metadata } from "next";

import { SecuritySettings } from "@/components/auth/security";
import { SectionPage } from "@/components/app/settings/section-page";
import { SingleSignOnSetting } from "@/components/app/settings/single-sign-on";
import { TeamSecuritySetting } from "@/components/app/settings/team-security";

export const metadata: Metadata = { title: "My account & security" };

export default function Page() {
  return (
    <SectionPage id="security">
      <div className="grid gap-6">
        <SecuritySettings />
        <TeamSecuritySetting />
        <SingleSignOnSetting />
      </div>
    </SectionPage>
  );
}
