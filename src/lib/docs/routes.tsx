import type { Metadata } from "next";
import { notFound, permanentRedirect, unstable_rethrow } from "next/navigation";

import { AudienceHome, DevelopersHome, DocView, findPage } from "@/components/docs/views";
import { JsonLd } from "@/components/seo/json-ld";
import { SITE_ORIGIN } from "@/lib/constants";
import { docsOrigin, loadDocs } from "@/lib/docs/load";
import { hostMap } from "@/lib/hosts";
import { docGraph } from "@/lib/seo/structured-data";

import { pagePath } from "../../../convex/lib/docs/catalog";
import { AUDIENCE_INFO, REDIRECTS, type DocAudience } from "../../../convex/lib/docs/model";

/**
 * The two audiences' routes share everything but their audience: /using-selestial and /developers, each with a
 * home and a page per published guide. A guide published later renders on its first visit (dynamicParams); an
 * unpublished one is "not found" everywhere, including any copy cached before (pages regenerate every minute).
 */
type SlugProps = { params: Promise<{ slug: string }> };

export function audienceRoutes(audience: DocAudience) {
  const info = AUDIENCE_INFO[audience];

  async function generateStaticParams() {
    try {
      return (await loadDocs()).filter((page) => page.audience === audience).map((page) => ({ slug: page.slug }));
    } catch {
      return [];
    }
  }

  async function homeMetadata(): Promise<Metadata> {
    return {
      title: audience === "developers" ? "Developers: Selestial API" : info.label,
      description: audience === "developers" ? "The Selestial API for invited cleaning companies and integration partners: send inquiries and job applications, read their status, and receive signed webhooks." : info.question,
      alternates: { canonical: `${docsOrigin()}${info.path}` },
    };
  }

  async function Home() {
    const pages = await loadDocs();
    return audience === "developers" ? <DevelopersHome pages={pages} /> : <AudienceHome audience={audience} pages={pages} />;
  }

  async function pageMetadata({ params }: SlugProps): Promise<Metadata> {
    const { slug } = await params;
    let pages;
    try {
      pages = await loadDocs();
    } catch (error) {
      unstable_rethrow(error);
      return {};
    }
    const page = findPage(pages, audience, slug);
    if (!page) return { title: "Not found", robots: { index: false } };
    const path = pagePath(page);
    return {
      title: page.title,
      description: page.summary,
      alternates: { canonical: `${docsOrigin()}${path}`, types: { "text/markdown": `${docsOrigin()}${path}.md` } },
      openGraph: { title: page.title, description: page.summary, type: "article" },
    };
  }

  async function Page({ params }: SlugProps) {
    const { slug } = await params;
    const moved = REDIRECTS[`${info.path}/${slug}`];
    if (moved) permanentRedirect(moved);
    const pages = await loadDocs();
    const page = findPage(pages, audience, slug);
    if (!page) notFound();
    return (
      <>
        <JsonLd graph={docGraph(page, docsOrigin(), hostMap(process.env).public ?? SITE_ORIGIN)} />
        <DocView page={page} pages={pages} />
      </>
    );
  }

  return { generateStaticParams, homeMetadata, Home, pageMetadata, Page };
}
