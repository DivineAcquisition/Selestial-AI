"use client";

import Link from "next/link";

import { mayDo, useOptionalCompany } from "@/components/app/company";
import { Workflow } from "@/components/icons";
import { Button } from "@/components/ui/button";

/** The workflows page, already filtered to one agent: how every agent's screen leads there. Hidden from people who may not see workflows. */
export const workflowsOf = (agent: string) => `/app/workflows?agent=${agent}`;

export function ViewWorkflows({ agent, variant = "outline" }: { agent: string; variant?: "outline" | "ghost" }) {
  const company = useOptionalCompany();
  if (!company || !mayDo(company, "view")) return null;
  return (
    <Button variant={variant} size="sm" aria-label="View workflows" title="View workflows" render={<Link href={workflowsOf(agent)} />}>
      <Workflow aria-hidden />
      {variant === "ghost" ? <span className="hidden sm:inline">Workflows</span> : "View workflows"}
    </Button>
  );
}
