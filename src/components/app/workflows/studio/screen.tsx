"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { hubReturn } from "@/lib/app/workflows";

/** One workflow the company made. */
export function WorkflowScreen({ workflowId }: { workflowId: string }) {
  const back = hubReturn(useSearchParams().get("from"));
  return (
    <main className="mx-auto grid w-full max-w-3xl gap-3 px-4 py-10" data-workflow={workflowId}>
      <h1 className="font-heading text-2xl tracking-tight text-strong">We couldn’t find that workflow</h1>
      <p className="text-sm text-muted-foreground">It may have been deleted, or it belongs to another company.</p>
      <Link href={back} className="text-sm font-medium text-brand-600 underline-offset-2 hover:underline">
        Back to Workflows
      </Link>
    </main>
  );
}
