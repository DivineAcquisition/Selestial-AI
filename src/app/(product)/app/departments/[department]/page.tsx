import { forward, type PageQuery } from "@/lib/app/forward";

/** Where each department's work is now. Departments have no page of their own: old links open the workspace that took it over. */
const NOW: Record<string, string> = { operations: "/app/agents/dispatch", growth: "/app/agents/sales", team: "/app/agents/recruiter" };

export default async function Page({ params, searchParams }: { params: Promise<{ department: string }>; searchParams: PageQuery }) {
  return forward(NOW[(await params).department] ?? "/app", searchParams);
}
