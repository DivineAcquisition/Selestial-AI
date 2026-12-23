import { AgentLockGate } from "@/components/app/billing/entitlements";
import { AgentSetupStrip } from "@/components/app/setup/agent-strip";

/** Every agent page passes the plan's answer first: an agent outside the plan shows its upgrade explanation (the server refuses its actions either way). */
export default function AgentsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AgentLockGate>
      <AgentSetupStrip />
      {children}
    </AgentLockGate>
  );
}
