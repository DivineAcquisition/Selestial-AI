import type { Metadata } from "next";
import Link from "next/link";

import { VideoWalkthrough, Walkthrough, TimelineDemo, BeforeAfterDemo, DecisionDemo } from "@/components/docs/visuals";
import { docsOrigin, loadDocs } from "@/lib/docs/load";
import { DEMO_INDEX } from "@/lib/docs/demos";

import { pagePath } from "../../../../convex/lib/docs/catalog";
import { tutorialById } from "../../../../convex/lib/tutorials/catalog";

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Walkthroughs", description: "Recorded and click-through walkthroughs of Selestial, with captions and transcripts.", alternates: { canonical: `${docsOrigin()}/walkthroughs` } };
}

/**
 * Every walkthrough in one place: recorded videos of published guides (checked in a real account), then the
 * click-throughs and timelines drawn with fictional records. Each links to the guide that does the real setup.
 */
export default async function WalkthroughsPage() {
  const pages = await loadDocs();
  const videos = pages.filter((page) => page.visual?.kind === "video");
  // Each demonstration is shown with the published page that uses it, if any.
  const usedBy = (kind: string, id: string) => pages.find((page) => page.visual && page.visual.kind === kind && "id" in page.visual && page.visual.id === id);
  return (
    <div className="mx-auto max-w-[920px] px-4 py-8 sm:px-8 sm:py-12">
      <header className="max-w-2xl">
        <p className="text-xs font-semibold tracking-[0.12em] text-brand-300 uppercase">Using Selestial</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-strong">Walkthroughs</h1>
        <p className="mt-3 text-[1.0625rem] leading-relaxed text-muted-foreground">See how a task goes before you do it. Watching or clicking through changes nothing in your account: each one links to the guide with the real steps.</p>
      </header>

      {videos.length ? (
        <section aria-labelledby="recorded" className="mt-10">
          <h2 id="recorded" className="font-display text-xl font-semibold text-strong">
            Recorded walkthroughs
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">Screen recordings followed in a real account, with captions and a transcript.</p>
          {videos.map((page) => {
            const tutorial = page.visual?.kind === "video" ? tutorialById(page.visual.tutorialId) : undefined;
            if (!tutorial?.media || !tutorial.transcript) return null;
            return (
              <div key={page.id}>
                <VideoWalkthrough pageId={page.id} title={tutorial.title} video={tutorial.media.video} poster={tutorial.media.poster} captions={tutorial.media.captions} transcript={tutorial.transcript} durationSeconds={tutorial.media.durationSeconds} />
                <GuideLink href={pagePath(page)} title={page.title} />
              </div>
            );
          })}
        </section>
      ) : null}

      <section aria-labelledby="examples" className="mt-12">
        <h2 id="examples" className="font-display text-xl font-semibold text-strong">
          Click-throughs and timelines
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">Simplified screens with fictional people and companies. Nothing here sends a message, charges a card or changes a record.</p>
        {DEMO_INDEX.map((demo) => {
          const page = usedBy(demo.kind, demo.id);
          return (
            <div key={demo.id} id={demo.id} className="scroll-mt-24">
              {demo.kind === "walkthrough" ? <Walkthrough id={demo.id} pageId={page?.id} /> : demo.kind === "timeline" ? <TimelineDemo id={demo.id} /> : demo.kind === "before_after" ? <BeforeAfterDemo id={demo.id} /> : <DecisionDemo id={demo.id} />}
              {page ? <GuideLink href={pagePath(page)} title={page.title} /> : null}
            </div>
          );
        })}
      </section>
    </div>
  );
}

function GuideLink({ href, title }: { href: string; title: string }) {
  return (
    <p className="-mt-3 mb-8 text-sm text-muted-foreground">
      Do it for real:{" "}
      <Link href={href} className="font-medium text-brand-300 underline underline-offset-4">
        {title}
      </Link>
    </p>
  );
}
