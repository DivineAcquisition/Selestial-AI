"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Component, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { isUnavailable } from "@/components/app/recovery";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { messageOf } from "@/lib/app/request-error";
import { hubReturn } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import { WorkflowEditor } from "./editor";

/** One workflow the company made. */
export function WorkflowScreen({ workflowId }: { workflowId: string }) {
  const params = useSearchParams();
  const back = hubReturn(params.get("from"));
  return (
    <Guard key={workflowId} back={back}>
      <Loaded workflowId={workflowId} back={back} asking={params.get("ask") === "1"} />
    </Guard>
  );
}

function Loaded({ workflowId, back, asking }: { workflowId: string; back: string; asking: boolean }) {
  const { companyId } = useCompany();
  const view = useQuery(api.workflowStudio.get, { companyId, workflowId });
  if (view === undefined)
    return (
      <div aria-busy="true" aria-label="Opening the workflow" className="grid gap-4">
        <Skeleton className="h-10 rounded-xl" />
        <Skeleton className="h-[60dvh] rounded-2xl" />
      </div>
    );
  return <WorkflowEditor key={view.id} view={view} back={back} startAsking={asking} />;
}

class Guard extends Component<{ children: ReactNode; back: string }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError(error: unknown) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const gone = isUnavailable(error);
    return (
      <div className="mx-auto grid w-full max-w-xl gap-3 py-10" role="alert">
        <h1 className="font-heading text-2xl tracking-tight text-strong">{gone ? "We couldn’t find that workflow" : "This workflow couldn’t open"}</h1>
        <p className="text-sm text-muted-foreground">{gone ? "It may have been deleted, belong to another company, or use an agent you don’t work with." : messageOf(error)}</p>
        <div className="flex flex-wrap gap-2">
          {gone ? null : (
            <Button variant="outline" size="sm" onClick={() => this.setState({ error: null })}>
              Try again
            </Button>
          )}
          <Button variant="outline" size="sm" render={<Link href={this.props.back} />}>
            Back to Workflows
          </Button>
        </div>
      </div>
    );
  }
}
