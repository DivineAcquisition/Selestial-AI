import type { Metadata } from "next";

import { DemoBookingsPanel } from "@/components/staff/demo-bookings";
import { GhlSecretPanel } from "@/components/staff/ghl-secret";
import { SetupFunnel } from "@/components/staff/setup-funnel";
import { StuckAccounts } from "@/components/staff/stuck-accounts";

export const metadata: Metadata = { title: "Setup funnel" };

export default function Page() {
  return (
    <div className="grid gap-8">
      <StuckAccounts />
      <DemoBookingsPanel />
      <GhlSecretPanel />
      <SetupFunnel />
    </div>
  );
}
