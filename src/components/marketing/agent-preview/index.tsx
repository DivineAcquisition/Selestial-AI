/** The preview at the top of an agent's public page: its own kind, from PREVIEWS in agent-previews.ts. */
import { PREVIEWS } from "@/lib/marketing/agent-previews";
import type { AgentPageId } from "@/lib/marketing/agent-pages";

import { BothWays, type WaysAgent } from "./both-ways";
import { DragTime, type DragAgent } from "./drag-time";
import { TwoSides, type SidesAgent } from "./two-sides";

export { BigScreens } from "./big-screens";

export function AgentPreview({ agent, name }: { agent: AgentPageId; name: string }) {
  const preview = PREVIEWS[agent];
  if (preview.kind === "drag") return <DragTime agent={agent as DragAgent} name={name} preview={preview} />;
  if (preview.kind === "sides") return <TwoSides agent={agent as SidesAgent} name={name} preview={preview} />;
  return <BothWays agent={agent as WaysAgent} preview={preview} />;
}
