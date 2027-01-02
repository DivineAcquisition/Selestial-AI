"use client";

/**
 * What every Recurring page stands in: its name, its parts, and the states a list can be in before it can be shown. A company's
 * list is made once from the plans it already has, and until then a page says so and never shows a zero.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";

import { Answer } from "@/components/app/agreements/look";
import { EmptyState } from "@/components/app/agentic/empty";
import { MoreMenu } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { FOCUS, VIEW_TRAY, viewPill, WHITE } from "@/components/app/glass";
import { Loading } from "@/components/app/load-problem";
import { useInSight } from "@/components/app/records/in-sight";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NEW_PLAN_PATH, RECURRING_PATH, RECURRING_SETTINGS_PATH, RECURRING_TABS, type RecurringTab } from "@/lib/app/recurring";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

export type Access = Extract<FunctionReturnType<typeof api.recurring.access>, { on: true }>;

export function useRecurring() {
  const { companyId } = useCompany();
  return useQuery(api.recurring.access, { companyId });
}

function Parts({ at, access }: { at: RecurringTab | null; access: Access }) {
  const strip = useInSight<HTMLElement>(at);
  return (
    <nav ref={strip} aria-label="Recurring" className={VIEW_TRAY}>
      {RECURRING_TABS.filter((tab) => tab.id !== "billing" || access.can.money).map((tab) => (
        <Link key={tab.id} href={tab.path} aria-current={tab.id === at ? "page" : undefined} className={viewPill(tab.id === at)}>
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function RecurringPage({ tab, title, actions, wait, children }: { tab: RecurringTab | null; title: ReactNode; actions?: ReactNode; /** Needs the list of plans. Memberships and settings don't. */ wait?: boolean; children: (access: Access) => ReactNode }) {
  const access = useRecurring();
  const path = usePathname();
  if (access === undefined)
    return (
      <div className="grid gap-4">
        <Answer page={RECURRING_PATH} title="" />
        <Loading title="Recurring is taking longer than usual">
          <Skeleton className="h-96 rounded-3xl" />
        </Loading>
      </div>
    );
  if (!access.on)
    return (
      <div className="grid gap-4">
        <Answer page={RECURRING_PATH} title="" />
        <div className={cn("rounded-3xl p-6", WHITE)}>
          <EmptyState inline title="Recurring isn't on for your company" detail="Your plans, visits and bills go on as they are. Find them in Clients, Sales and Revenue." />
        </div>
      </div>
    );
  const menu = [{ label: "Bring plans in", href: "/app/migration" }, ...(path === RECURRING_SETTINGS_PATH ? [] : [{ label: "Settings", href: RECURRING_SETTINGS_PATH }])];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer
        page={RECURRING_PATH}
        title={title}
        actions={
          <>
            {actions ??
              (access.can.create ? (
                <Button variant="primary" render={<Link href={NEW_PLAN_PATH} />}>
                  <Plus aria-hidden /> New plan
                </Button>
              ) : null)}
            <MoreMenu label="More for Recurring" actions={menu} />
          </>
        }
      />
      <Parts at={tab} access={access} />
      {wait && access.list !== "ready" ? <NotReady access={access} /> : children(access)}
    </div>
  );
}

/** The list isn't there yet. Said plainly, with how far it has got. */
function NotReady({ access }: { access: Access }) {
  const { companyId } = useCompany();
  const prepare = useMutation(api.recurring.prepare);
  const { busy, error, run, again } = useRun({ repeatable: true });
  const making = access.list === "making";
  return (
    <div className={cn("rounded-3xl p-6", WHITE)} aria-live="polite">
      <EmptyState
        inline
        title={making ? "Putting your plans together" : access.list === "failed" ? "The list stopped part way" : "See every repeating client in one place"}
        detail={making ? `${access.made.toLocaleString("en-US")} records looked at so far. You can leave this page.` : access.can.manage ? "Selestial reads the plans you already have. It changes none of them." : "Ask the Owner or a Manager to open Recurring once."}
        action={
          !making && access.can.manage ? (
            <Button variant="primary" loading={busy} onClick={() => void run(() => prepare({ companyId, again: access.list === "failed" }))}>
              Show my plans
            </Button>
          ) : undefined
        }
      />
      <FormError message={error} onRetry={again} busy={busy} className="mt-3" />
    </div>
  );
}

export const textLink = cn("font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300", FOCUS);
/** A figure nobody may be wrong about: a dash and the reason, never a zero, while it isn't known. */
export const Unknown = ({ why }: { why: string }) => (
  <span title={why}>
    <span aria-hidden>—</span>
    <span className="sr-only">{why}</span>
  </span>
);
