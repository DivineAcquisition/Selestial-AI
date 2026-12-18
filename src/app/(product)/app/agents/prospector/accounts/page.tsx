import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorAccountsScreen } from "@/components/app/prospector/accounts";

export const metadata: Metadata = { title: "Accounts · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). */
export default function Page() {
  return (
    <Suspense>
      <ProspectorAccountsScreen />
    </Suspense>
  );
}
