"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { ViewTabs } from "@/components/app/agentic";
import { canManage, useCompany } from "@/components/app/company";

import { CompanyNotices, type Audience } from "./company-notices";
import { NotificationPreferences } from "./notification-preferences";

type View = "me" | "customers" | "contractors" | "office";
const VIEWS = [
  { id: "me", label: "My notifications", hint: "What Selestial tells you" },
  { id: "customers", label: "Customers", hint: "What your customers are told" },
  { id: "contractors", label: "Contractors", hint: "What the people who do the work are told" },
  { id: "office", label: "Office", hint: "What your own team hears about" },
] as const satisfies readonly { id: View; label: string; hint: string }[];
const AUDIENCE: Record<Exclude<View, "me">, Audience> = { customers: "customer", contractors: "cleaner", office: "office" };

/**
 * Settings › Notifications. Everyone has My notifications. Owners and Managers also set what the company tells customers,
 * contractors and the office; the tabs are left out for everyone else, and the server refuses them anyway.
 */
export function NotificationSettings() {
  const { role } = useCompany();
  const params = useSearchParams();
  const manager = canManage(role);
  const asked = VIEWS.find((one) => one.id === params.get("for"))?.id ?? "me";
  const view: View = manager ? asked : "me";
  // The view lives in the address without a navigation, so Back and a shared link keep it.
  const setView = (next: View) => {
    const url = new URL(window.location.href);
    if (next === "me") url.searchParams.delete("for");
    else url.searchParams.set("for", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  };
  return (
    <div className="grid gap-5">
      {manager ? (
        <div className="max-w-full overflow-x-auto">
          <ViewTabs label="Whose notifications" views={VIEWS} value={view} onChange={setView} />
        </div>
      ) : null}
      {view === "me" ? <NotificationPreferences /> : <CompanyNotices audience={AUDIENCE[view]} />}
      {view !== "me" || !manager ? (
        <p className="text-sm text-muted-foreground">
          Every other email Selestial sends for your company is in{" "}
          <Link href="/app/settings/company-messages" className="font-medium text-brand-600 underline-offset-2 hover:underline">
            Company messages &amp; previews
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}
