/**
 * "Inside Selestial": what the product looks like, drawn the way the ads draw it. A two-tone headline over a lavender
 * panel holding example cards from the app: the setup, the weekly summary, a Sales inquiry and a Dispatch call-out.
 * Every card is marked Example and uses made-up records; the words describe what the product does today.
 */
import Image from "next/image";

import { AgentCard } from "@/components/app/billing/agent-card";
import { agentPortrait } from "@/components/app/agent";
import { CalendarIcon, ClipboardList, Mail, Phone, PlugZap, TableIcon, TriangleAlert, Users } from "@/components/icons";
import { BlurFade } from "@/components/ui/blur-fade";
import { marketingLead, marketingPageGutter, marketingSectionTitle, marketingShell } from "@/lib/marketing/ui";
import { cn } from "@/lib/utils";

const accentText = "bg-[linear-gradient(95deg,#9C7DFF,#6A43F0_45%,#3E2A9E)] bg-clip-text text-transparent";

type Tone = "done" | "needs" | "offered" | "waiting";
const TONE: Record<Tone, string> = {
  done: "border-emerald-200 bg-emerald-50 text-emerald-700",
  needs: "border-amber-200 bg-amber-50 text-amber-800",
  offered: "border-[#7B57FA]/25 bg-[#F3EFFF] text-[#4B2BC9]",
  waiting: "border-border bg-muted text-muted-foreground",
};

function Chip({ tone, children }: { tone: Tone; children: React.ReactNode }) {
  return <span className={cn("shrink-0 rounded-lg border px-2.5 py-0.5 text-xs font-semibold", TONE[tone])}>{children}</span>;
}

/** One card from the app, as the ads show it: an icon, a title, the Example badge, then its rows. */
function ExampleCard({ icon: Icon, title, children, className }: { icon?: React.ComponentType<{ className?: string }>; title: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("overflow-hidden rounded-2xl bg-white text-left shadow-[0_24px_50px_-30px_rgba(36,22,104,0.55)] ring-1 ring-black/5", className)}>
      <div className="flex items-center gap-2.5 border-b border-[#EEEAF7] px-4 py-3">
        {Icon ? <Icon className="size-4 shrink-0 text-[#5E5872]" aria-hidden /> : null}
        <p className="min-w-0 flex-1 truncate text-[15px] font-semibold text-[#100D1C]">{title}</p>
        <span className="rounded-md border border-[#E4E0EE] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.12em] text-[#8A849C] uppercase">Example</span>
      </div>
      <div className="grid gap-2 p-3">{children}</div>
    </div>
  );
}

function Row({ lead, title, detail, chip }: { lead: React.ReactNode; title: string; detail: string; chip?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#EEEAF7] bg-[#FCFBFF] px-3 py-2.5">
      {lead}
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-[#100D1C]">{title}</p>
        <p className="text-xs text-[#5E5872]">{detail}</p>
      </div>
      {chip}
    </div>
  );
}

function IconTile({ icon: Icon }: { icon: React.ComponentType<{ className?: string }> }) {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#F3EFFF] text-[#5B2FE0]" aria-hidden>
      <Icon className="size-4" />
    </span>
  );
}

function Face({ agent }: { agent: string }) {
  return <Image src={agentPortrait(agent)} alt="" width={72} height={72} className="size-9 shrink-0 rounded-full object-cover" />;
}

/** The lavender panel the cards sit on, as in the ads. */
function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("relative isolate overflow-hidden rounded-[28px] p-4 sm:p-6", className)}>
      <div
        aria-hidden
        className="absolute -inset-[10%] -z-10 blur-[30px]"
        style={{ background: "radial-gradient(45% 60% at 8% 10%,#E6DDFF 0%,transparent 70%),radial-gradient(50% 70% at 100% 100%,#5B2FE0 0%,rgba(91,47,224,.6) 40%,transparent 80%),linear-gradient(160deg,#C9B6FF,#9C7DFF 55%,#6A43F0)" }}
      />
      {children}
    </div>
  );
}

/** A row: eyebrow, two-tone headline and one line beside its panel; `flip` puts the panel first on wide screens. */
function Tile({ eyebrow, strong, accent, lead, children, flip = false }: { eyebrow: string; strong: string; accent: string; lead: React.ReactNode; children: React.ReactNode; flip?: boolean }) {
  return (
    <article className={cn("grid items-center gap-8 lg:gap-14", flip ? "lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]" : "lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]")}>
      <div className={cn("grid content-start gap-4", flip && "lg:order-2")}>
      <p className="inline-flex items-center gap-2 text-sm font-semibold text-[#100D1C]">
        <span aria-hidden className="size-3.5 rounded-[4px] bg-gradient-to-br from-[#9C7DFF] to-[#5B2FE0]" />
        {eyebrow}
      </p>
      <h3 className="font-heading text-[1.9rem] leading-[1.05] font-bold tracking-tight text-[#100D1C] sm:text-[2.3rem]">
        <span className="block">{strong}</span>
        <span className={cn("block", accentText)}>{accent}</span>
      </h3>
      <p className="max-w-lg text-[15px] leading-relaxed text-[#5E5872]">{lead}</p>
      </div>
      <div className={cn("min-w-0", flip && "lg:order-1")}>{children}</div>
    </article>
  );
}

function SetupShowcase() {
  return (
    <Tile eyebrow="Setup" strong="Start with" accent="your prices and crew." lead="Review your services, hours and team before agents start work.">
      <Panel className="grid gap-3 lg:grid-cols-[1.25fr_1fr] lg:items-end">
        <ExampleCard icon={PlugZap} title="Your setup">
          <Row lead={<IconTile icon={Mail} />} title="Gmail" detail="Inquiries and hiring email" chip={<Chip tone="done">Connected</Chip>} />
          <Row lead={<IconTile icon={Phone} />} title="Quo" detail="Your business texting" chip={<Chip tone="done">Connected</Chip>} />
          <Row lead={<IconTile icon={CalendarIcon} />} title="Google Calendar" detail="Your open times" chip={<Chip tone="done">Connected</Chip>} />
          <Row lead={<IconTile icon={TableIcon} />} title="Services and prices" detail="What Sales quotes from" chip={<Chip tone="done">Loaded</Chip>} />
        </ExampleCard>
        <ExampleCard icon={ClipboardList} title="Setup call" className="lg:rotate-2">
          <ol className="grid gap-3 px-1 py-1">
            {[
              ["Tools connected", "By our team", true],
              ["Prices and cleaners loaded", "From what you send us", true],
              ["Dispatch order set", "Your rules", true],
              ["You pick each role's level", "Off to Act automatically", false],
            ].map(([title, detail, done]) => (
              <li key={title as string} className="flex gap-3">
                <span aria-hidden className={cn("mt-1 size-3.5 shrink-0 rounded-full", done ? "bg-[#8C66FF]" : "border-2 border-[#8C66FF] bg-white")} />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-[#100D1C]">{title}</span>
                  <span className="block text-xs text-[#5E5872]">{detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </ExampleCard>
      </Panel>
    </Tile>
  );
}

function WeeklyShowcase() {
  return (
    <Tile flip eyebrow="Every week" strong="See what’s done" accent="and what needs you." lead="This week’s quotes went out. A customer wants to reschedule and the reply is ready for review.">
      <Panel className="grid gap-3 lg:grid-cols-[1.35fr_1fr] lg:items-end">
        <ExampleCard icon={Mail} title="Your weekly summary">
          <Row lead={<Face agent="sales" />} title="Sales" detail="Inquiries answered and quoted" chip={<Chip tone="done">Done</Chip>} />
          <Row lead={<Face agent="dispatch" />} title="Dispatch" detail="Open jobs offered to available cleaners" chip={<Chip tone="done">Done</Chip>} />
          <Row lead={<Face agent="recruiter" />} title="Recruiter" detail="Applicants screened, interviews booked" chip={<Chip tone="done">Done</Chip>} />
          <Row lead={<Face agent="customer-care" />} title="Care" detail="A reschedule reply drafted" chip={<Chip tone="needs">Needs you</Chip>} />
        </ExampleCard>
        <AgentCard agent="customer-care" name="Care" className="bg-white lg:rotate-2" footer={<p className="text-xs text-[#5E5872]">Review the reply before it goes out.</p>} />
      </Panel>
    </Tile>
  );
}

function SalesShowcase() {
  return (
    <Tile flip eyebrow="Sales" strong="A new lead asks" accent="for a price." lead={<><span className="font-semibold text-[#100D1C]">Sales</span> uses your rates to quote the job and follows up if the customer goes quiet.</>}>
      <Panel className="grid gap-3">
        <ExampleCard title={<span className="flex items-center gap-2"><Face agent="sales" />Sales · New inquiry</span>}>
          <p className="max-w-[85%] rounded-2xl rounded-tl-md bg-[#F1EFF6] px-4 py-2.5 text-sm text-[#100D1C]">Hi! Can I get a quote for a 3 bed, 2 bath this Friday?</p>
          <p className="ml-auto max-w-[85%] rounded-2xl rounded-tr-md bg-[linear-gradient(135deg,#7B57FA,#5B2FE0)] px-4 py-2.5 text-sm text-white">Thanks for reaching out! Your quote for a standard clean is attached, from our published prices. Friday has 9 AM or 1 PM open.</p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Chip tone="done">Quote sent</Chip>
            <Chip tone="offered">Follow-up scheduled</Chip>
          </div>
        </ExampleCard>
        <div className="grid gap-3 sm:grid-cols-2">
          <ExampleCard title="Follow-ups">
            <Row lead={<IconTile icon={Mail} />} title="Follow-up 1" detail="After the quote" chip={<Chip tone="done">Sent</Chip>} />
            <Row lead={<IconTile icon={Mail} />} title="Follow-up 2" detail="If no reply" chip={<Chip tone="waiting">Scheduled</Chip>} />
          </ExampleCard>
          <ExampleCard title="Where leads come in">
            <Row lead={<IconTile icon={Mail} />} title="Gmail" detail="Website and email inquiries" chip={<Chip tone="done">Connected</Chip>} />
            <Row lead={<IconTile icon={Phone} />} title="Quo" detail="Texts to your number" chip={<Chip tone="done">Connected</Chip>} />
          </ExampleCard>
        </div>
      </Panel>
    </Tile>
  );
}

function DispatchShowcase() {
  return (
    <Tile eyebrow="Dispatch" strong="A cleaner calls out" accent="at 7 AM." lead={<><span className="font-semibold text-[#100D1C]">Dispatch</span> texts available cleaners in your preferred order and alerts you if nobody accepts.</>}>
      <Panel className="grid gap-3 lg:grid-cols-2 lg:items-start">
        <ExampleCard icon={CalendarIcon} title="Open visit">
          <div className="rounded-xl border border-[#EEEAF7] bg-[#FCFBFF] px-3 py-3">
            <p className="text-sm font-semibold text-[#100D1C]">10:00 AM · Standard clean</p>
            <p className="text-xs text-[#5E5872]">3 bed · 2 bath · Example customer</p>
            <span className="mt-2 inline-block"><Chip tone="needs">Cleaner called out</Chip></span>
          </div>
          <Row lead={<IconTile icon={Phone} />} title="Cleaner replies" detail="By text link" />
        </ExampleCard>
        <ExampleCard icon={Users} title="Offer order">
          <Row lead={<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#F1EFF6] text-sm font-semibold text-[#100D1C]">1</span>} title="Closest, right skills" detail="Distance · skills · hours" chip={<Chip tone="offered">Offered</Chip>} />
          <Row lead={<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#F1EFF6] text-sm font-semibold text-[#100D1C]">2</span>} title="Next in your order" detail="Preferences" chip={<Chip tone="waiting">Waiting</Chip>} />
          <Row lead={<IconTile icon={TriangleAlert} />} title="If nobody can" detail="Raised to you" />
        </ExampleCard>
      </Panel>
    </Tile>
  );
}

/** The section: four looks inside the product, one to a row, words and panel alternating sides. */
export function InsideSelestial() {
  return (
    <section id="inside-selestial" className={cn(marketingPageGutter, "scroll-mt-24 border-t border-border py-20 sm:py-28")}>
      <BlurFade inView offset={12} blur="2px" duration={0.55} className={marketingShell}>
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.14em] text-[#5E5872] uppercase">
          <span aria-hidden className="size-2.5 rounded-[3px] bg-gradient-to-br from-[#9C7DFF] to-[#3E2A9E]" />
          Inside Selestial
        </p>
        <h2 className={cn(marketingSectionTitle, "mt-4")}>
          A week at <span className={accentText}>your cleaning company</span>
        </h2>
        <p className={cn(marketingLead, "mt-4")}>See how a quote, a call-out and a customer request show up in your weekly summary.</p>
        <div className="mt-14 grid gap-y-20 sm:gap-y-24">
          <SetupShowcase />
          <SalesShowcase />
          <DispatchShowcase />
          <WeeklyShowcase />
        </div>
      </BlurFade>
    </section>
  );
}
