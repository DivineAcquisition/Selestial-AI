"use client";

/**
 * Workflows (docs/workflows/16-workspace-build.md, "The page"): build one by asking, from scratch or from a template;
 * find every one the company has; see what each did, record by record; and settle what is waiting on a person. What is
 * being looked at lives in the address, so coming back from the editor lands on the same list.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Component, useCallback, useRef, useState, type ReactNode } from "react";

import { ViewTabs } from "@/components/app/agentic";
import { ActionMenu } from "@/components/app/clients/menu";
import { mayDo, useCompany } from "@/components/app/company";
import { PageHeader } from "@/components/app/layout";
import { ChevronDown, Plus, WifiOff } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { builtInRow, customRow, viewOf, withQuery, type View } from "@/lib/app/studio/hub";
import { useOnline } from "@/lib/app/use-online";
import { workflowHref, WORKFLOWS_PATH } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import { Attention } from "./attention";
import { MyWorkflows } from "./mine";
import { BuildPrompt } from "./prompt";
import { RunHistory } from "./runs";
import { Templates } from "./templates";

const CRUMBS = [{ label: "Company", href: "/app" }, { label: "Workflows" }];

export function WorkflowsHub() {
  const company = useCompany();
  if (!mayDo(company, "view"))
    return (
      <div className="grid gap-4">
        <PageHeader title="Workflows" crumbs={CRUMBS} />
        <p className="rounded-2xl border border-border bg-card px-5 py-8 text-center text-sm text-muted-foreground">You don’t have access to Workflows. Your Owner decides who does, in Settings, Team.</p>
      </div>
    );
  return (
    <Guard>
      <Hub />
    </Guard>
  );
}

function Hub() {
  const { companyId } = useCompany();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const online = useOnline();
  const list = useQuery(api.workflowStudio.list, { companyId });
  const overview = useQuery(api.workflowsActivity.overview, { companyId });
  const needs = useQuery(api.workflowStudio.attention, { companyId });
  const create = useMutation(api.workflowStudio.create);
  const box = useRef<HTMLTextAreaElement>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = params.toString();
  const view = viewOf(params.get("view"));
  const get = (key: string) => (params.get(key) ?? "").slice(0, 100);
  const put = useCallback(
    (patch: Record<string, string | null>, how: "push" | "replace" = "replace") => {
      // Next reads the address back into useSearchParams for both of these.
      const next = `${pathname}${withQuery(window.location.search, patch)}`;
      if (how === "push") window.history.pushState(null, "", next);
      else window.history.replaceState(null, "", next);
    },
    [pathname],
  );
  const show = (next: View) => put({ view: next === "mine" ? null : next, q: null, agent: null, status: null, trigger: null, workflow: null, revision: null, from: null, until: null, run: null }, "push");
  const here = `${WORKFLOWS_PATH}${search ? `?${search}` : ""}`;

  if (list === undefined) return <Loading />;
  const canDraft = list.powers.includes("draft");
  const rows = [...list.workflows.map((row) => customRow(row, workflowHref(row.id, { from: here }))), ...(overview?.workflows.map(builtInRow) ?? [])];
  const blank = () => {
    setCreating(true);
    setError(null);
    create({ companyId }).then(
      (made) => router.push(workflowHref(made.id, { from: here })),
      (caught: unknown) => {
        setCreating(false);
        setError(messageOf(caught));
      },
    );
  };

  return (
    <div className="grid gap-5" data-testid="workflows-hub">
      <PageHeader
        title="Workflows"
        crumbs={CRUMBS}
        actions={
          canDraft ? (
            <ActionMenu
              label="New workflow"
              className="h-9 bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground data-[popup-open]:bg-primary/90 data-[popup-open]:text-primary-foreground"
              trigger={
                <span className="inline-flex items-center gap-1.5">
                  <Plus aria-hidden className="size-4" /> {creating ? "Making it…" : "New workflow"} <ChevronDown aria-hidden className="size-3.5" />
                </span>
              }
              actions={[
                {
                  label: "Build it with AI",
                  onSelect: () => {
                    // After the menu gives focus back to its button.
                    setTimeout(() => box.current?.focus(), 60);
                  },
                },
                { label: "Start from scratch", disabled: creating, onSelect: blank },
                { label: "Use a template", onSelect: () => show("templates") },
              ]}
            />
          ) : null
        }
      />
      {!online ? (
        <p className="flex items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-4 py-2 text-xs text-strong">
          <WifiOff aria-hidden className="size-4" /> You’re offline. This may be out of date, and nothing here can be changed until you’re back.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {overview && !overview.enabled ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">Workflows aren’t switched on for this company yet. You can build and test; Selestial switches publishing on. Until then your agents follow their Playbooks.</p>
      ) : list.runs ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
          {list.runs.words} You can still build and test here.{" "}
          {list.runs.code === "plan" ? (
            <Link href="/app/settings/billing" className="font-medium text-brand-300 underline-offset-2 hover:underline">
              See plans
            </Link>
          ) : null}
        </p>
      ) : null}
      {canDraft ? <BuildPrompt box={box} from={here} /> : null}
      <div className="grid gap-4">
        <ViewTabs
          label="Workflows"
          value={view}
          onChange={show}
          views={[
            { id: "mine", label: "My workflows", count: overview ? rows.length : undefined },
            { id: "templates", label: "Templates" },
            { id: "runs", label: "Run history" },
            { id: "attention", label: "Needs attention", count: needs?.length || undefined },
          ]}
        />
        <Guard key={view}>
          {view === "templates" ? (
            <Templates q={get("q")} setQ={(q) => put({ q })} canDraft={canDraft} here={here} />
          ) : view === "attention" ? (
            <Attention needs={needs} />
          ) : view === "runs" ? (
            <RunHistory
              rows={rows}
              overview={overview}
              filters={{ workflow: get("workflow"), revision: get("revision"), agent: get("agent"), status: get("status"), q: get("q"), from: get("from"), until: get("until") }}
              setFilters={(patch) => put({ ...patch, run: null })}
              openId={params.get("run")}
              onOpen={(run) => put({ run }, "push")}
            />
          ) : (
            <>
              <MyWorkflows rows={rows} filters={{ q: get("q"), agent: get("agent"), status: get("status"), trigger: get("trigger") }} setFilters={(patch) => put(patch)} powers={list.powers} here={here} partial={overview === undefined ? "Still loading the workflows Selestial built…" : null} />
              {overview?.playbookOnly.length ? (
                <p className="text-xs text-muted-foreground">
                  No built-in workflow:{" "}
                  {overview.playbookOnly.map((row, index) => (
                    <span key={row.agent}>
                      {index ? ", " : ""}
                      <Link href={row.href} title={row.words} className="font-medium text-strong underline-offset-2 hover:underline">
                        {row.name}
                      </Link>
                    </span>
                  ))}{" "}
                  follow their Playbooks. Your own workflows can use every agent.
                </p>
              ) : null}
            </>
          )}
        </Guard>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="grid gap-5" aria-busy="true" aria-label="Loading workflows">
      <PageHeader title="Workflows" crumbs={CRUMBS} />
      <Skeleton className="h-36 rounded-2xl" />
      <Skeleton className="h-72 rounded-2xl" />
    </div>
  );
}

/** One part that fails says so and can be tried again, without taking the rest of the page with it. */
class Guard extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="grid justify-items-start gap-3 rounded-2xl border border-border bg-card p-5 text-sm">
        <p className="font-medium text-strong">This couldn’t load</p>
        <p className="text-muted-foreground">{messageOf(this.state.error)}</p>
        <Button size="sm" variant="outline" onClick={() => this.setState({ error: null })}>
          Try again
        </Button>
      </div>
    );
  }
}
