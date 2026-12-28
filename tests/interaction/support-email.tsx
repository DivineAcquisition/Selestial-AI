/**
 * The email support agent's screens (./check-support-email.mjs): the real staff desk, one request, its metrics and the
 * customer's own view, over answers the real backend gave for made-up people (convex/supportEmailAgent.test.ts writes
 * tests/fixtures/supportEmailScreens.json). `?view=` picks one.
 */
import fixture from "../fixtures/supportEmailScreens.json";

import { CompanyProvider } from "@/components/app/company";
import { RequestThread } from "@/components/app/help/requests";
import { SupportDesk, SupportRequestDetail } from "@/components/staff/support-desk";
import { SupportMetrics } from "@/components/staff/support-metrics";

const params = () => new URLSearchParams(window.location.search);

export function prepareSupportEmail() {
  const w = window as Window & { __answers?: Record<string, unknown> };
  const queues: Record<string, unknown[]> = { ai_handling: fixture.waiting.queue, needs_staff: fixture.handed.queue };
  const queue = Object.fromEntries(Object.entries(queues));
  const nothing: unknown[] = [];
  Object.assign((w.__answers ??= {}), {
    "supportDesk:counts": fixture.handed.counts,
    "supportDesk:queue": (args: { view: string }) => queue[args.view] ?? nothing,
    "supportDesk:request": params().get("view") === "draft" ? fixture.draft.request : fixture.handed.request,
    "supportMetrics:overview": fixture.metrics,
    "supportRequests:get": fixture.waiting.member,
  });
}

const VIEWS: Record<string, () => React.ReactNode> = {
  queue: () => <SupportDesk />,
  handed: () => <SupportRequestDetail />,
  draft: () => <SupportRequestDetail />,
  metrics: () => <SupportMetrics />,
  member: () => (
    <CompanyProvider company={{ companyId: "company-a" as never, name: "Bright Test Cleaning", timezone: "America/Chicago", role: "owner" }}>
      <RequestThread companyId={"company-a" as never} requestId={"request-a" as never} titleLevel={1} isOwner emailUpdates />
    </CompanyProvider>
  ),
};

export function SupportEmailDemo() {
  return <>{VIEWS[params().get("view") ?? "queue"]()}</>;
}
