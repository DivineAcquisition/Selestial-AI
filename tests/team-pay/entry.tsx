/**
 * The Pay run browser checks' page: the real Finance › Team Pay › Pay run screen, mounted over the answers
 * convex/teamPayScreens.test.ts wrote through the real backend, with "convex/react" and "next/*" replaced by the
 * interaction harness's stand-ins (tests/interaction/mocks). Every change is recorded, never sent.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { PayRelease } from "@/components/app/finance/pay-release";

type Answers = Record<string, unknown> & { period: { from: string; to: string }; previews: Record<string, unknown> };
type HarnessWindow = Window & { __sets?: Record<string, Answers>; __answers?: Record<string, unknown> };
const w = window as HarnessWindow;
const chosen = w.__sets![new URLSearchParams(location.search).get("answers") ?? "ready"];

// A review answers for what was asked: now, a scheduled time, or paying them yourself.
w.__answers = {
  ...chosen,
  "payRelease:preview": (args: { route: string; scheduledLocal?: unknown }) => (args.route !== "live_provider" ? chosen.previews.outside : args.scheduledLocal ? chosen.previews.later : chosen.previews.now),
  "members:list": [{ id: "m1", name: "Owner", role: "owner", status: "active" }],
};

function Screen() {
  const [period, setPeriod] = useState(chosen.period);
  return <PayRelease period={period} onPeriod={setPeriod} />;
}
createRoot(document.getElementById("root")!).render(
  <CompanyProvider company={{ companyId: "c" as never, name: "Harbor Cleaning", timezone: "America/Chicago", role: "owner" }}>
    <Screen />
  </CompanyProvider>,
);
