import type { Metadata } from "next";

import { FoundingPartnerActivation } from "@/components/app/founding-partner/activate";

export const metadata: Metadata = { title: "Founding Partner", referrer: "no-referrer" };

export default function Page() {
  return <FoundingPartnerActivation />;
}
