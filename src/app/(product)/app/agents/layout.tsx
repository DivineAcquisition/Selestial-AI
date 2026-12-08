import { AgentLockGate } from "@/components/app/billing/entitlements";

/** Every agent page passes the plan's answer first: an agent outside the plan shows its upgrade explanation (the server refuses its actions either way). */
export default function AgentsLayout({ children }: { children: React.ReactNode }) {
  return <AgentLockGate>{children}</AgentLockGate>;
}
