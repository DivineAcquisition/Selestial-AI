"use client";

import { createContext, useContext } from "react";

import type { Id } from "../../../convex/_generated/dataModel";
import { ROLE_POWERS, type WorkflowPower } from "../../../convex/lib/workflows/powers";

export type Role = "owner" | "manager" | "office";
/** `userId` is the signed-in person, so what this browser keeps (unsaved drafts) is kept per person and company. */
export type Company = { companyId: Id<"companies">; name: string; timezone: string; role: Role; /** Limited to some branches or sites: pages that cover the whole company are left out of the menu. */ limited?: true; /** Selestial Support is looking, not the Owner: what only the Owner may open isn't asked for. */ support?: true; /** A Supervisor's workspace: links to pages they don't have are left out. */ supervisor?: true; userId?: string; /** What this person may do with workflows; absent, what their role always could (convex/lib/workflows/powers.ts). */ workflowPowers?: readonly WorkflowPower[] };

const CompanyContext = createContext<Company | null>(null);

export function CompanyProvider({ company, children }: { company: Company; children: React.ReactNode }) {
  return <CompanyContext.Provider value={company}>{children}</CompanyContext.Provider>;
}

/** The company the signed-in person is working in. Every query and mutation takes its id. */
export function useCompany(): Company {
  const company = useContext(CompanyContext);
  if (!company) throw new Error("useCompany needs a CompanyProvider");
  return company;
}

/** The company, where there is one: for code that also runs outside a workspace (a staff view, a link page). */
export function useOptionalCompany(): Company | null {
  return useContext(CompanyContext);
}

/** Whether the signed-in person may do this with workflows. A courtesy for the screen: Convex checks every call. */
export const mayDo = (company: Pick<Company, "role" | "workflowPowers">, power: WorkflowPower) => (company.role === "owner" ? true : (company.workflowPowers ?? ROLE_POWERS[company.role]).includes(power));

export const canManage = (role: Role) => role === "owner" || role === "manager";
