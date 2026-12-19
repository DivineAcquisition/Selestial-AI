/**
 * An agent's card, in the look of Selestial's "How the agents actually work" ads: a coloured gradient band on top,
 * the agent's portrait in a white tile that overlaps the band, its name, department and focus, a tag, one plain
 * sentence of what it does, and a footer the caller supplies (a state line and a button).
 *
 * The sentence says only what the agent does. No figure is promised.
 */
import Image from "next/image";

import { agentPortrait } from "@/components/app/agent";
import { cn } from "@/lib/utils";

export type AgentCardWords = {
  department: string;
  focus: string;
  tag: string;
  line: string;
  band: string;
};

/** The band colours follow the ads: Sales violet, Dispatch amber, Recruiter green; the rest pick their own hue. */
export const AGENT_CARD: Record<string, AgentCardWords> = {
  sales: {
    department: "Growth",
    focus: "your inquiries",
    tag: "Leads",
    line: "Answers every inquiry and quotes from the prices you publish. Follows up until they reply.",
    band: "linear-gradient(100deg,#6A43F0 0%,#9C7DFF 45%,#D9CEFF 100%)",
  },
  dispatch: {
    department: "Operations",
    focus: "your schedule",
    tag: "Call-outs",
    line: "Offers open visits to your cleaners in your order. They accept from a text link.",
    band: "linear-gradient(100deg,#E7AE45 0%,#F3CB78 50%,#FCEBC2 100%)",
  },
  recruiter: {
    department: "Team",
    focus: "your hiring",
    tag: "Hiring",
    line: "Screens every applicant against your requirements and books interviews into your open times.",
    band: "linear-gradient(100deg,#B8F0D8 0%,#7FDDB6 50%,#45C595 100%)",
  },
  retention: {
    department: "Growth",
    focus: "your past customers",
    tag: "Win-backs",
    line: "Follows up with customers who stopped booking and helps recover a visit that went wrong.",
    band: "linear-gradient(100deg,#E9679A 0%,#F4A3C2 50%,#FCDDE9 100%)",
  },
  "customer-care": {
    department: "Operations",
    focus: "your clients",
    tag: "Requests",
    line: "Handles routine client requests and passes schedule changes to Dispatch.",
    band: "linear-gradient(100deg,#3E97EC 0%,#86C1F6 50%,#D6EAFD 100%)",
  },
  marketing: {
    department: "Growth",
    focus: "your campaigns",
    tag: "Campaigns",
    line: "Prepares campaigns, posts and ads for you to review before anything goes out.",
    band: "linear-gradient(100deg,#EE7B55 0%,#F6AE8F 50%,#FDE2D6 100%)",
  },
  quality: {
    department: "Operations",
    focus: "your visits",
    tag: "Visit checks",
    line: "Reads the evidence from each visit and prepares improvements for your team.",
    band: "linear-gradient(100deg,#23A9A4 0%,#6FCFCB 50%,#CDEFEE 100%)",
  },
  prospector: {
    department: "Growth",
    focus: "commercial accounts",
    tag: "Accounts",
    line: "Finds commercial accounts worth pursuing and prepares the first approach for you to review.",
    band: "linear-gradient(100deg,#4A5CE8 0%,#8E9BF5 50%,#D8DDFD 100%)",
  },
};

/** The agent's band: its gradient with a soft highlight, as on the cards. Also used alone, as a page's top band. */
export function AgentBand({ agent, className, children }: { agent: string; className?: string; children?: React.ReactNode }) {
  return (
    <div className={cn("relative isolate overflow-hidden", className)}>
      <div aria-hidden className="absolute -inset-[10%] -z-10 blur-[10px]" style={{ background: AGENT_CARD[agent]?.band ?? "linear-gradient(100deg,#6A43F0,#D9CEFF)" }} />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(40%_80%_at_70%_20%,rgba(255,255,255,0.55),transparent_70%)]" />
      {children}
    </div>
  );
}

export function AgentCard({
  agent,
  name,
  badge,
  footer,
  className,
  size = "md",
  headingLevel = "h3",
}: {
  agent: string;
  name: string;
  /** "lg" for a page's hero: a taller band, a bigger portrait and name. */
  size?: "md" | "lg";
  headingLevel?: "h2" | "h3";
  /** A small chip on the band, such as the plan the agent comes with. */
  badge?: React.ReactNode;
  footer?: React.ReactNode;
  className?: string;
}) {
  const words = AGENT_CARD[agent];
  const Heading = headingLevel;
  const lg = size === "lg";
  return (
    <article
      data-agent-card={agent}
      className={cn(
        "relative flex flex-col overflow-hidden rounded-2xl bg-card text-center shadow-[0_18px_40px_-28px_rgba(58,38,176,0.45)] ring-1 ring-[#7B57FA]/12 dark:ring-white/10",
        className,
      )}
    >
      <AgentBand agent={agent} className={lg ? "h-28" : "h-20"} />
      {badge ? <div className="absolute top-3 right-3">{badge}</div> : null}
      <div className={cn("relative flex justify-center", lg ? "-mt-16" : "-mt-11")}>
        <span className="rounded-[1.35rem] bg-white p-1.5 shadow-[0_10px_24px_-12px_rgba(16,13,28,0.45)] dark:bg-[#17142a]">
          <Image
            src={agentPortrait(agent)}
            alt=""
            width={128}
            height={128}
            className={cn("rounded-full object-cover", lg ? "size-24" : "size-16")}
          />
        </span>
      </div>
      <div className="flex flex-1 flex-col items-center gap-2 px-5 pt-3 pb-5">
        <Heading className={cn("font-heading leading-tight font-bold tracking-tight text-strong", lg ? "text-2xl" : "text-lg")}>
          {name}
        </Heading>
        {words ? (
          <>
            <p className="-mt-1 text-sm text-muted-foreground">
              {words.department} · {words.focus}
            </p>
            <span className="rounded-lg border border-[#7B57FA]/20 bg-[#F3EFFF] px-2.5 py-0.5 text-xs font-semibold text-[#4B2BC9] dark:border-white/10 dark:bg-white/10 dark:text-[#C3B6FE]">
              {words.tag}
            </span>
            <p className="text-sm leading-6 text-[#5E5872] dark:text-white/70">
              {words.line}
            </p>
          </>
        ) : null}
        {footer ? (
          <div className="mt-auto grid w-full gap-2 pt-2">{footer}</div>
        ) : null}
      </div>
    </article>
  );
}

/**
 * The top of an agent's own page in the workspace: its band, its portrait in the white tile, and its department, focus
 * and tag, as on its card. The page's own title follows, so the name isn't repeated here.
 */
export function AgentPageBand({ agent }: { agent: string }) {
  const words = AGENT_CARD[agent];
  return (
    <div data-agent-band={agent} className="overflow-hidden rounded-2xl bg-card ring-1 ring-[#7B57FA]/12 dark:ring-white/10">
      <AgentBand agent={agent} className="h-14" />
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-4 pb-3 sm:px-5">
        <span className="relative z-10 -mt-9 rounded-2xl bg-white p-1 shadow-[0_10px_24px_-12px_rgba(16,13,28,0.45)] dark:bg-[#17142a]">
          <Image src={agentPortrait(agent)} alt="" width={112} height={112} className="size-14 rounded-full object-cover" />
        </span>
        {words ? (
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 pb-0.5">
            <p className="text-sm text-muted-foreground">
              {words.department} · {words.focus}
            </p>
            <span className="rounded-lg border border-[#7B57FA]/20 bg-[#F3EFFF] px-2.5 py-0.5 text-xs font-semibold text-[#4B2BC9] dark:border-white/10 dark:bg-white/10 dark:text-[#C3B6FE]">{words.tag}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
