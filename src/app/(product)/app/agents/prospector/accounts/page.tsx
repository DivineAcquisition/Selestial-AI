import type { Metadata } from "next";
import { Suspense } from "react";

import { ProspectorAccountsScreen } from "@/components/app/prospector/accounts";
import { AccountsView } from "@/components/app/prospector/views/accounts";
import { ViewsSwitch } from "@/components/app/prospector/views/switch";

export const metadata: Metadata = { title: "Accounts · Prospector" };

/** Prospector is released (docs/prospector/04-launch.md). Its five views are switched on company by company (08-five-views.md). */
export default function Page() {
  return (
    <Suspense>
      <ViewsSwitch on={<AccountsView />} off={<ProspectorAccountsScreen />} />
    </Suspense>
  );
}
