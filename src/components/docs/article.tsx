/**
 * One documentation page, in the structure every guide shares (docs/docs-hub/00-architecture.md): title and
 * outcome, availability and prerequisites, a visual near the top, steps, what Selestial does and what stays yours,
 * how to check it worked, common problems, the next step. Advanced detail is folded.
 */
import Link from "next/link";

import { ArrowRight, Check, CircleAlertIcon, Info } from "@/components/icons";
import { INTEGRATIONS } from "@/lib/app/integrations";
import { IMPORT_TEMPLATES } from "@/lib/docs/templates";
import { cn } from "@/lib/utils";

import { FIELD_LABELS, GUESSES, type ImportField } from "../../../convex/lib/clients/importing";
import { pagePath } from "../../../convex/lib/docs/catalog";
import { collectionById, type Block, type DocLink, type DocPage, type Visual } from "../../../convex/lib/docs/model";
import { tutorialById } from "../../../convex/lib/tutorials/catalog";
import { AgentWorkflow, LevelsVisual, PermissionTable } from "./agent-visuals";
import { Feedback, OpenInSelestial } from "./feedback";
import { BeforeAfterDemo, DecisionDemo, TimelineDemo, VideoWalkthrough, Walkthrough } from "./visuals";

const link = "font-medium text-brand-300 underline decoration-brand-500/30 underline-offset-4 hover:decoration-brand-500";

/** "doc:<id>" to the page's address among the published pages; null when it isn't published. */
export function resolveLink(target: DocLink, pages: DocPage[]): string | null {
  if (target.href.startsWith("doc:")) {
    const page = pages.find((row) => row.id === target.href.slice(4));
    return page ? pagePath(page) : null;
  }
  return target.href;
}

function VisualBlock({ visual, page }: { visual: Visual; page: DocPage }) {
  switch (visual.kind) {
    case "video": {
      const tutorial = tutorialById(visual.tutorialId);
      if (!tutorial?.media || !tutorial.transcript) return null;
      return <VideoWalkthrough pageId={page.id} title={tutorial.title} video={tutorial.media.video} poster={tutorial.media.poster} captions={tutorial.media.captions} transcript={tutorial.transcript} durationSeconds={tutorial.media.durationSeconds} />;
    }
    case "walkthrough":
      return <Walkthrough id={visual.id} pageId={page.id} />;
    case "workflow":
      return <AgentWorkflow agent={visual.agent} />;
    case "permissions":
      return <PermissionTable agent={visual.agent} />;
    case "timeline":
      return <TimelineDemo id={visual.id} />;
    case "before_after":
      return <BeforeAfterDemo id={visual.id} />;
    case "decision":
      return <DecisionDemo id={visual.id} />;
    case "levels":
      return <LevelsVisual />;
  }
}

function Generated({ id }: { id: Extract<Block, { kind: "generated" }>["id"] }) {
  if (id === "integrations") {
    const rows = INTEGRATIONS.filter((item) => item.status.kind !== "planned");
    const planned = INTEGRATIONS.filter((item) => item.status.kind === "planned");
    return (
      <>
        <Table head={["App", "What it does in Selestial", "Lets agents"]} rows={rows.map((item) => [item.name, item.does + (item.note ? ` ${item.note}` : ""), item.can.join(", ")])} />
        {planned.length ? <p className="text-sm text-muted-foreground">Listed but not built yet, so they can only be requested: {planned.map((item) => item.name).join(", ")}.</p> : null}
      </>
    );
  }
  if (id === "client-columns") {
    return <Table head={["Selestial field", "Header names it recognizes"]} rows={(Object.keys(FIELD_LABELS) as ImportField[]).map((field) => [FIELD_LABELS[field], GUESSES[field].join(", ")])} />;
  }
  return <Table head={["Template", "For", "Columns"]} rows={IMPORT_TEMPLATES.map((template) => [template.file, template.what, template.columns.join(", ")])} links={IMPORT_TEMPLATES.map((template) => `/templates/${template.file}`)} />;
}

function Table({ head, rows, links }: { head: string[]; rows: string[][]; links?: string[] }) {
  return (
    <div className="not-prose my-4 overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-background text-xs text-muted-foreground">
          <tr>
            {head.map((cell, i) => (
              <th key={i} scope="col" className="px-3 py-2 font-medium">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r} className="border-t border-border align-top">
              {row.map((cell, c) => (
                <td key={c} className={cn("px-3 py-2", c === 0 ? "font-medium text-strong" : "text-muted-foreground")}>
                  {c === 0 && links?.[r] ? (
                    <a href={links[r]} download className={link}>
                      {cell}
                    </a>
                  ) : (
                    cell
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BlockView({ block }: { block: Block }) {
  switch (block.kind) {
    case "p":
      return <p>{block.text}</p>;
    case "list":
      return block.ordered ? (
        <ol>
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ol>
      ) : (
        <ul>
          {block.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      );
    case "table":
      return <Table head={block.head} rows={block.rows} />;
    case "note":
      return (
        <div className={cn("not-prose my-4 flex gap-2.5 rounded-xl border p-3 text-sm", block.tone === "caution" ? "border-amber-600/25 bg-amber-50/70 text-amber-950" : "border-brand-500/20 bg-brand-950/50 text-strong")}>
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{block.text}</p>
        </div>
      );
    case "code":
      return (
        <div className="not-prose my-4 overflow-hidden rounded-xl border border-border">
          {block.title ? <p className="border-b border-border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground">{block.title}</p> : null}
          <pre className="overflow-x-auto bg-[#16151f] p-3 text-[13px] leading-relaxed text-[#ece9f7]">
            <code>{block.code}</code>
          </pre>
        </div>
      );
    case "generated":
      return <Generated id={block.id} />;
  }
}

function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="scroll-mt-24">
      {children}
    </h2>
  );
}

/** The headings a page shows, for "On this page". */
export function outline(page: DocPage): { id: string; title: string }[] {
  const items: { id: string; title: string }[] = [];
  if (page.steps.length) items.push({ id: "steps", title: "Steps" });
  if (page.control) items.push({ id: "who-does-what", title: page.agent ? "What it does, what stays yours" : "What Selestial does, what stays yours" });
  if (page.agent) items.push({ id: "permissions", title: "Permissions" });
  if (page.verify.length) items.push({ id: "verify", title: "Check that it worked" });
  if (page.problems.length) items.push({ id: "problems", title: "Common problems" });
  for (const section of page.sections) items.push({ id: section.id, title: section.title });
  return items;
}

export function Article({ page, pages, appHref }: { page: DocPage; pages: DocPage[]; appHref: (path: string) => string }) {
  const collection = collectionById(page.collection);
  const next = page.next ? { ...page.next, to: resolveLink(page.next, pages) } : null;
  const related = page.related.map((item) => ({ ...item, to: resolveLink(item, pages) })).filter((item) => item.to);
  const href = (target: string) => (target.startsWith("/app") ? appHref(target) : target);
  // Developer pages put their reference in sections; product pages fold advanced detail.
  const folded = page.audience === "product";
  return (
    <article className="min-w-0">
      <header className="grid gap-3">
        {collection ? <p className="text-xs font-semibold tracking-[0.12em] text-brand-300 uppercase">{collection.title}</p> : null}
        <h1 className="font-display text-[1.75rem] leading-tight font-semibold tracking-tight text-strong sm:text-[2rem]">{page.title}</h1>
        <p className="max-w-[65ch] text-[1.0625rem] leading-relaxed text-muted-foreground">{page.summary}</p>
        <dl className="mt-1 flex flex-wrap gap-2 text-xs">
          {page.availability.status === "available" ? (
            <Fact icon="ok">Available</Fact>
          ) : (
            <Fact icon="note">{page.availability.note}</Fact>
          )}
          {page.plans ? <Fact>{page.plans}</Fact> : null}
          <Fact>Checked {formatDay(page.verifiedOn)}</Fact>
        </dl>
        {page.openIn ? (
          <div className="mt-1">
            <OpenInSelestial pageId={page.id} label={page.openIn.label} href={href(page.openIn.href)} />
          </div>
        ) : null}
      </header>

      <div className="prose prose-slate mt-6 max-w-[70ch] prose-headings:font-display prose-headings:text-strong prose-h2:mt-10 prose-h2:text-xl prose-p:text-[0.975rem] prose-p:leading-relaxed prose-li:text-[0.975rem] prose-strong:text-strong">
        {page.who || page.prerequisites.length ? (
          <div className="not-prose grid gap-2 rounded-xl border border-border bg-card p-4 text-sm">
            <p>
              <span className="font-medium text-strong">Who: </span>
              <span className="text-muted-foreground">{page.who}</span>
            </p>
            {page.prerequisites.length ? (
              <div>
                <p className="font-medium text-strong">Before you start</p>
                <ul className="mt-1 grid list-disc gap-1 pl-5 text-muted-foreground">
                  {page.prerequisites.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {page.visual ? <VisualBlock visual={page.visual} page={page} /> : null}

        {page.steps.length ? (
          <>
            <H2 id="steps">Steps</H2>
            <ol>
              {page.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </>
        ) : null}

        {page.control ? (
          <>
            <H2 id="who-does-what">{page.agent ? "What it does, what stays yours" : "What Selestial does, what stays yours"}</H2>
            <div className="not-prose grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-brand-500/25 bg-brand-950/40 p-4">
                <p className="text-sm font-semibold text-strong">{page.agent ? "The agent" : "Selestial"}</p>
                <ul className="mt-2 grid gap-1.5 text-sm text-strong">
                  {page.control.selestial.map((item) => (
                    <li key={item} className="flex gap-2">
                      <Check className="mt-0.5 size-4 shrink-0 text-brand-500" aria-hidden />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="rounded-xl border border-border bg-card p-4">
                <p className="text-sm font-semibold text-strong">You</p>
                <ul className="mt-2 grid gap-1.5 text-sm text-strong">
                  {page.control.you.map((item) => (
                    <li key={item} className="flex gap-2">
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#211a35]" aria-hidden />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </>
        ) : null}

        {page.agent ? (
          <>
            <H2 id="permissions">Permissions</H2>
            <p>Read from the same settings the agent follows. Change any level in Settings › Agent permissions.</p>
            <PermissionTable agent={page.agent} />
          </>
        ) : null}

        {page.verify.length ? (
          <>
            <H2 id="verify">Check that it worked</H2>
            <ul>
              {page.verify.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </>
        ) : null}

        {page.problems.length ? (
          <>
            <H2 id="problems">Common problems</H2>
            <div className="not-prose grid gap-2">
              {page.problems.map((row) => (
                <details key={row.problem} className="group rounded-xl border border-border bg-card">
                  <summary className="flex cursor-pointer items-start gap-2 px-4 py-3 text-sm font-medium text-strong outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                    <CircleAlertIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                    {row.problem}
                  </summary>
                  <p className="px-4 pb-3 pl-10 text-sm text-muted-foreground">{row.fix}</p>
                </details>
              ))}
            </div>
          </>
        ) : null}

        {page.sections.map((section) =>
          folded && section.id !== "pause" ? (
            <details key={section.id} className="not-prose mt-8 rounded-xl border border-border bg-card">
              <summary id={section.id} className="cursor-pointer scroll-mt-24 px-4 py-3 text-base font-semibold text-strong outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                {section.title}
              </summary>
              <div className="prose prose-slate max-w-none px-4 pb-4">
                {section.blocks.map((block, i) => (
                  <BlockView key={i} block={block} />
                ))}
              </div>
            </details>
          ) : (
            <section key={section.id}>
              <H2 id={section.id}>{section.title}</H2>
              {section.blocks.map((block, i) => (
                <BlockView key={i} block={block} />
              ))}
            </section>
          ),
        )}
      </div>

      {next?.to || related.length ? (
        <nav aria-label="Next" className="mt-10 grid gap-3 sm:grid-cols-2">
          {next?.to ? (
            <Link href={href(next.to)} className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-colors hover:border-brand-500/40 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none">
              <span>
                <span className="block text-xs text-muted-foreground">Next</span>
                <span className="font-medium text-strong">{next.label}</span>
              </span>
              <ArrowRight className="size-4 text-brand-500" aria-hidden />
            </Link>
          ) : null}
          {related.length ? (
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-xs text-muted-foreground">Related</p>
              <ul className="mt-1 grid gap-1 text-sm">
                {related.map((item) => (
                  <li key={item.href}>
                    <Link href={href(item.to!)} className={link}>
                      {item.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </nav>
      ) : null}

      <Feedback pageId={page.id} markdownHref={`${pagePath(page)}.md`} />
    </article>
  );
}

function Fact({ children, icon }: { children: React.ReactNode; icon?: "ok" | "note" }) {
  return (
    <div className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1", icon === "note" ? "border-amber-600/25 bg-amber-50/70 text-amber-950" : "border-border bg-card text-muted-foreground")}>
      {icon === "ok" ? <Check className="size-3.5 text-brand-500" aria-hidden /> : icon === "note" ? <Info className="size-3.5" aria-hidden /> : null}
      <dd>{children}</dd>
    </div>
  );
}

/** "2026-12-06" as "December 6, 2026", in UTC. */
export function formatDay(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  if (!year || !month || !day) return iso;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}
