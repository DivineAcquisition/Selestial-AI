import type { Metadata } from "next";

import { SetupFunnel } from "@/components/staff/setup-funnel";
import { StuckAccounts } from "@/components/staff/stuck-accounts";

export const metadata: Metadata = { title: "Setup funnel" };

export default function Page() {
  return (
    <div className="grid gap-8">
      <StuckAccounts />
      <SetupFunnel />
    </div>
  );
}
