/**
 * The documentation's page bodies: an audience's home and one guide with its "On this page" panel. Server
 * components; the routes in src/app/(docs) load the published pages and pass them in.
 */
import Link from "next/link";

import { ArrowRight, BookOpen, LifeBuoy, PlayCircle } from "@/components/icons";
import { hostMap, hrefFor } from "@/lib/hosts";
import { SPOT_ART, type SpotArt } from "@/components/brand/illustrations";
import { cn } from "@/lib/utils";

/** Each guide collection's illustration, by its subject (components/brand/illustrations.tsx). */
const COLLECTION_ART: Record<string, SpotArt> = {
  "getting-started": "launch",
  agents: "standard",
  "clients-bookings": "calendar",
  "cleaners-field": "applicant",
  communications: "messages",
  billing: "pricing",
  account: "allClear",
  troubleshooting: "connect",
  "dev-inbound": "connect",
  "dev-files": "knowledge",
  "dev-integrations": "connect",
};

function CollectionArt({ id }: { id: string }) {
  const Art = SPOT_ART[COLLECTION_ART[id] ?? "knowledge"];
  return <Art className="size-14 shrink-0" />;
}

import { navigationFor, pagePath } from "../../../convex/lib/docs/catalog";
import { AUDIENCE_INFO, type DocAudience, type DocPage } from "../../../convex/lib/docs/model";
import type { SearchEntry } from "../../../convex/lib/docs/search";
import { DeveloperDocs, DOCS_SECTIONS } from "@/components/developers/docs";

import { Article, outline } from "./article";
import type { DocsNav } from "./shell";

const focusRing = "outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

/** The sidebar for both audiences: titles and addresses only. */
export function docsNav(pages: DocPage[]): DocsNav {
  const of = (audience: DocAudience) => navigationFor(pages, audience).map((collection) => ({ id: collection.id, title: collection.title, pages: collection.pages.map((page) => ({ id: page.id, title: page.title, path: pagePath(page) })) }));
  return { product: of("product"), developers: of("developers") };
}

/** A workspace address as a link from the docs: on the workspace's own host when hosts are split. */
export function appHref(path: string): string {
  return hrefFor(path, hostMap(process.env));
}

export function findPage(pages: DocPage[], audience: DocAudience, slug: string): DocPage | undefined {
  return pages.find((page) => page.audience === audience && page.slug === slug);
}

/** The pages each home features first, when they're published. */
const FEATURED: Record<DocAudience, string[]> = {
  product: ["setup-company", "help-activate-first-agent", "docs-approvals", "docs-agent-dispatch"],
  developers: ["dev-google-lead-forms", "dev-import-formats", "dev-connected-apps"],
};

export function DocView({ page, pages }: { page: DocPage; pages: DocPage[] }) {
  const items = outline(page);
  return (
    <div className="mx-auto grid max-w-[1120px] gap-10 px-4 py-8 sm:px-8 sm:py-10 xl:grid-cols-[minmax(0,1fr)_14rem]">
      <div className="min-w-0">
        <Breadcrumb page={page} />
        <Article page={page} pages={pages} appHref={appHref} />
      </div>
      <aside className="hidden xl:block" aria-label="On this page">
        <div className="sticky top-24 grid gap-6">
          {items.length ? (
            <nav aria-label="On this page">
              <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">On this page</p>
              <ul className="mt-2 grid gap-1 border-l border-border text-sm">
                {items.map((item) => (
                  <li key={item.id}>
                    <a href={`#${item.id}`} className={cn("-ml-px block border-l border-transparent py-0.5 pl-3 text-muted-foreground hover:border-brand-500 hover:text-strong", focusRing)}>
                      {item.title}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ) : null}
          <div className="rounded-xl border border-border bg-card p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium text-strong">
              <LifeBuoy className="size-4 text-brand-500" aria-hidden />
              Need more help?
            </p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Signed in, the support assistant in Help & Support answers from these same guides.</p>
            <a href={appHref("/app/help?tab=answers")} className={cn("mt-2 inline-flex text-xs font-medium text-brand-300 underline underline-offset-4", focusRing)}>
              Ask in Selestial
            </a>
          </div>
        </div>
      </aside>
    </div>
  );
}

function Breadcrumb({ page }: { page: DocPage }) {
  const info = AUDIENCE_INFO[page.audience];
  return (
    <nav aria-label="Breadcrumb" className="mb-4 text-sm text-muted-foreground">
      <ol className="flex flex-wrap items-center gap-1.5">
        <li>
          <Link href={info.path} className={cn("hover:text-strong", focusRing)}>
            {info.label}
          </Link>
        </li>
        <li aria-hidden>/</li>
        <li aria-current="page" className="text-strong">
          {page.title}
        </li>
      </ol>
    </nav>
  );
}

export function AudienceHome({ audience, pages }: { audience: DocAudience; pages: DocPage[] }) {
  const info = AUDIENCE_INFO[audience];
  const nav = navigationFor(pages, audience);
  const featured = FEATURED[audience].map((id) => pages.find((page) => page.id === id)).filter((page): page is DocPage => Boolean(page));
  return (
    <div className="mx-auto max-w-[1040px] px-4 py-8 sm:px-8 sm:py-12">
      <header className="max-w-2xl">
        <p className="text-xs font-semibold tracking-[0.12em] text-brand-300 uppercase">{info.label}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-strong sm:text-[2.25rem]">{audience === "product" ? "Get Selestial working for your cleaning business" : "Connect to Selestial"}</h1>
        <p className="mt-3 text-[1.0625rem] leading-relaxed text-muted-foreground">
          {audience === "product"
            ? "Set up your company, put your agents to work, and know what each one does on its own and what waits for you. Every guide was checked against the current release."
            : "What another system can send to Selestial today, the exact formats and responses, and what isn't available yet. Built only from what Selestial actually accepts."}
        </p>
        <p className="mt-4 text-sm text-muted-foreground">
          Press <kbd className="rounded border border-border bg-card px-1.5 text-xs">Ctrl K</kbd> or <kbd className="rounded border border-border bg-card px-1.5 text-xs">/</kbd> to search.
        </p>
      </header>

      {featured.length ? (
        <section aria-labelledby="start-here" className="mt-10">
          <h2 id="start-here" className="text-sm font-semibold text-strong">
            {audience === "product" ? "Start here" : "Most read"}
          </h2>
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {featured.map((page) => (
              <li key={page.id}>
                <Link href={pagePath(page)} className={cn("group flex h-full flex-col rounded-xl border border-border bg-card p-4 transition-colors hover:border-brand-500/40", focusRing)}>
                  <span className="flex items-center gap-2 font-medium text-strong">
                    {page.visual?.kind === "video" ? <PlayCircle className="size-4 text-brand-500" aria-label="Has a recorded walkthrough" /> : <BookOpen className="size-4 text-brand-500" aria-hidden />}
                    {page.title}
                  </span>
                  <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{page.summary}</span>
                  <span className="mt-auto flex items-center gap-1 pt-3 text-xs font-medium text-brand-300">
                    Read
                    <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="mt-12 grid gap-10 md:grid-cols-2">
        {nav.map((collection) => (
          <section key={collection.id} aria-labelledby={`c-${collection.id}`}>
            <div className="flex items-center gap-3">
              <CollectionArt id={collection.id} />
              <div className="min-w-0">
                <h2 id={`c-${collection.id}`} className="font-display text-lg font-semibold text-strong">
                  {collection.title}
                </h2>
                <p className="mt-0.5 text-sm text-muted-foreground">{collection.description}</p>
              </div>
            </div>
            <ul className="mt-3 grid gap-1">
              {collection.pages.map((page) => (
                <li key={page.id}>
                  <Link href={pagePath(page)} className={cn("flex items-baseline justify-between gap-3 rounded-lg px-2 py-1.5 text-sm text-strong hover:bg-muted", focusRing)}>
                    <span>{page.title}</span>
                    {page.availability.status !== "available" ? <span className="shrink-0 rounded-full bg-amber-50 px-2 text-[11px] text-amber-900">{page.availability.status === "limited" ? "Limits" : "Not available"}</span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {audience === "product" ? (
        <section className="mt-12 rounded-2xl border border-brand-500/20 bg-brand-950/50 p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-strong">See it before you set it up</h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Click-through walkthroughs and timelines with fictional records. They show the flow; they don’t set anything up in your account.</p>
          <Link href="/walkthroughs" className={cn("mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-300", focusRing)}>
            Browse walkthroughs
            <ArrowRight className="size-4" aria-hidden />
          </Link>
        </section>
      ) : null}
    </div>
  );
}

/**
 * The Developers home: the Selestial API reference, generated from the API's own contract
 * (src/components/developers/docs.tsx, convex/lib/developer), followed by the other ways to connect. The API
 * reference keeps its section anchors (/developers#authentication and the rest), which Settings › Developer access
 * links to.
 */
export function DevelopersHome({ pages }: { pages: DocPage[] }) {
  const nav = navigationFor(pages, "developers");
  return (
    <>
      <DeveloperDocs />
      {nav.length ? (
        <section aria-labelledby="other-ways" className="mx-auto max-w-6xl border-t border-border px-5 py-10 sm:px-6 lg:px-8">
          <h2 id="other-ways" className="font-display text-xl font-semibold text-strong">
            Other ways to connect
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Endpoints and formats that work without developer access.</p>
          <div className="mt-6 grid gap-8 md:grid-cols-3">
            {nav.map((collection) => (
              <div key={collection.id}>
                <div className="flex items-center gap-2.5">
                  <CollectionArt id={collection.id} />
                  <h3 className="text-sm font-semibold text-strong">{collection.title}</h3>
                </div>
                <ul className="mt-2 grid gap-1">
                  {collection.pages.map((page) => (
                    <li key={page.id}>
                      <Link href={pagePath(page)} className={cn("block rounded-lg px-2 py-1.5 text-sm hover:bg-muted", focusRing)}>
                        <span className="font-medium text-strong">{page.title}</span>
                        <span className="mt-0.5 block text-muted-foreground">{page.summary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

/** The API reference's sections, as search entries: it isn't a docs page, but readers search for it. */
export function apiSearchEntries(): SearchEntry[] {
  return DOCS_SECTIONS.map((section) => ({
    id: `api-${section.id}`,
    audience: "developers" as const,
    title: section.id === "overview" ? "Selestial API" : `${section.label} · Selestial API`,
    summary: section.id === "overview" ? "Send inquiries and applications, read their status, and receive signed webhooks." : `The Selestial API reference: ${section.label.toLowerCase()}.`,
    path: section.id === "overview" ? "/developers" : `/developers#${section.id}`,
    collection: "Selestial API",
    text: `api v1 rest http key keys token bearer openapi ${section.label} ${API_KEYWORDS[section.id] ?? ""}`,
  }));
}

const API_KEYWORDS: Record<string, string> = {
  authentication: "authorization header secret sel live test",
  webhooks: "events outbound callback endpoint",
  signatures: "webhook webhooks hmac signature verify verifying signing secret",
  "rate-limits": "429 throttle limit quota",
  errors: "error codes 400 401 403 404 409 422",
  idempotency: "idempotency key retry duplicate",
  scopes: "permissions scope",
  testing: "sandbox test key",
  endpoints: "inquiries applications routes",
  consent: "sms consent permission disclosure",
  access: "invite invitation request access pilot",
};
