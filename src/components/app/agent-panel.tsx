/**
 * An agent standing in a panel of their own colours, saying the one thing a page is about (docs/design-system/07-agent-
 * panels.md). The words are the page's own, worked out from its records by the screen that draws it; the portrait is
 * decoration. The colours are the portrait's: light with dark ink in the light theme, and the same hue deep with light ink
 * in the dark one, so a panel never glares. Text on a panel always takes the panel's own ink (inherited, or agentSoft).
 */
import Image from "next/image";

import type { AgentId } from "@/components/app/agent";
import { cn } from "@/lib/utils";

/** From the portrait's backdrop: its two colours, then ink that reads on both (at least 7:1). `night` is the same two hues for the dark theme. `ratio` is the cut-out's own. */
const LOOK: Record<AgentId, { from: string; to: string; ink: string; soft: string; night: [string, string]; ratio: number }> = {
  dispatch: { from: "#ffd86b", to: "#ffb066", ink: "#2b1900", soft: "#543807", night: ["#4b3916", "#3d2614"], ratio: 200 / 214 },
  recruiter: { from: "#9ff3c6", to: "#66d3bd", ink: "#063527", soft: "#0d4736", night: ["#17493b", "#10362f"], ratio: 200 / 214 },
  "customer-care": { from: "#f6b2cf", to: "#c4a9f7", ink: "#33103a", soft: "#4a2152", night: ["#4a2340", "#2f2352"], ratio: 202 / 212 },
  sales: { from: "#c0abff", to: "#dcc0ff", ink: "#23104f", soft: "#38206e", night: ["#36276e", "#3a2559"], ratio: 192 / 214 },
  marketing: { from: "#ffc09a", to: "#ff9d94", ink: "#3a0f0a", soft: "#551a12", night: ["#55281c", "#4a1d22"], ratio: 190 / 208 },
  quality: { from: "#93e0ff", to: "#8cc4ff", ink: "#06263f", soft: "#0c3a5c", night: ["#123f5c", "#152f57"], ratio: 204 / 210 },
  retention: { from: "#ffb0dd", to: "#cbb4ff", ink: "#370f35", soft: "#4e1f4c", night: ["#4c2145", "#302459"], ratio: 194 / 214 },
  prospector: { from: "#b9c4ff", to: "#9aa8fb", ink: "#121a4d", soft: "#202a66", night: ["#25306e", "#1c2457"], ratio: 192 / 200 },
};

/** One colour by day and another by night. `.dark` sets --agent-day to 0% (globals.css), so an inline style follows the theme. */
const themed = (day: string, night: string) => `color-mix(in srgb, ${day} var(--agent-day, 100%), ${night})`;
const pale = (color: string, amount: number) => `color-mix(in srgb, ${color} ${amount}%, #ffffff)`;

export function agentWash(agent: AgentId): React.CSSProperties {
  const { from, to, ink, night } = LOOK[agent];
  return {
    color: themed(ink, pale(from, 14)),
    background: `radial-gradient(120% 90% at 12% 0%, ${themed("rgb(255 255 255 / .7)", `color-mix(in srgb, ${from} 16%, transparent)`)}, transparent 55%), radial-gradient(90% 80% at 100% 100%, ${themed("rgb(255 255 255 / .3)", "transparent")}, transparent 60%), linear-gradient(155deg, ${themed(from, night[0])}, ${themed(to, night[1])})`,
  };
}

/** The quieter ink on an agent's own colours. */
export const agentSoft = (agent: AgentId) => themed(LOOK[agent].soft, pale(LOOK[agent].from, 45));

/**
 * A badge in the agent's own colours, for what it says about that agent: `strong` when it waits on a person, soft for the
 * rest. Nothing for an agent without a portrait of its own.
 */
export function agentTint(agent: string, strong: boolean): React.CSSProperties | undefined {
  const look = LOOK[agent as AgentId];
  if (!look) return undefined;
  const { from, to, ink, soft, night } = look;
  const edge = `inset 0 0 0 1px ${themed(`color-mix(in srgb, ${soft} 16%, transparent)`, `color-mix(in srgb, ${from} 34%, transparent)`)}`;
  return strong
    ? { color: themed(ink, pale(from, 14)), background: `linear-gradient(145deg, ${themed(from, night[0])}, ${themed(to, night[1])})`, boxShadow: edge }
    : { color: themed(soft, pale(from, 45)), background: `color-mix(in srgb, ${from} 26%, var(--card))` };
}

/** Head and shoulders, cut out of the portrait's circle. Size it by height; it stands on the panel's bottom edge. */
export function AgentBust({ agent, className }: { agent: AgentId; className?: string }) {
  return <Image src={`/agents/bust/${agent}.svg`} alt="" width={Math.round(640 * LOOK[agent].ratio)} height={640} unoptimized className={cn("pointer-events-none w-auto max-w-none select-none", className)} />;
}

export function AgentPanel({ agent, title, children, action, className }: { agent: AgentId; /** What matters most on this page right now, in a sentence. */ title: string; children?: React.ReactNode; action?: React.ReactNode; className?: string }) {
  return (
    <section aria-label={title} data-agent-panel={agent} className={cn("relative isolate overflow-hidden rounded-3xl", className)} style={agentWash(agent)}>
      <div className="flex min-h-40 items-stretch gap-6 @2xl/main:min-h-44">
        <div className="grid min-w-0 flex-1 content-center gap-4 py-6 ps-5 @2xl/main:py-7 @2xl/main:ps-8">
          <div className="min-w-0 @max-2xl/main:pe-28">
            <p role="status" className="font-heading text-[1.6rem] leading-[1.1] font-semibold tracking-[-0.035em] text-balance @2xl/main:text-[2.25rem]">
              {title}
            </p>
            {children ? (
              <div className="mt-2 text-sm leading-relaxed text-pretty @2xl/main:text-base" style={{ color: agentSoft(agent) }}>
                {children}
              </div>
            ) : null}
          </div>
          {action ? <div className="flex flex-wrap items-center gap-2 @2xl/main:hidden">{action}</div> : null}
        </div>
        {/* Standing on the panel's bottom edge: beside the words, or behind their corner where there's no room. */}
        <AgentBust agent={agent} className="absolute right-0 bottom-0 -z-10 h-32 self-end @2xl/main:static @2xl/main:z-auto @2xl/main:h-40 @2xl/main:shrink-0" />
        {action ? <div className="hidden shrink-0 items-center gap-2 pe-8 @2xl/main:flex">{action}</div> : <span aria-hidden className="hidden w-6 @2xl/main:block" />}
      </div>
    </section>
  );
}
