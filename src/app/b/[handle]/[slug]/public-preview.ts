import "server-only";
import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { connection } from "next/server";

import { SITE_ORIGIN } from "@/lib/constants";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { parseOrigin } from "@/lib/hosts";

import { api } from "../../../../../convex/_generated/api";
import type { StepDef } from "../../../../../convex/lib/booking/definition";

export type BookingRoute = { params: Promise<{ handle: string; slug: string }> };

/** Where a shared booking link opens: the link host once it is set, the site otherwise. A setting that isn't an origin is ignored. */
export const linkOrigin = () => parseOrigin(process.env.LINK_ORIGIN) ?? SITE_ORIGIN;

/**
 * What a shared booking link may show: the published page only, read again for every request (no cache is shared between
 * companies or kept past a republish). It reads bookingPublic.page, which never answers with a draft, a private
 * booking or an unpublished form, so none of them can reach a share card.
 */
export async function publishedPreview({ params }: BookingRoute) {
  await connection();
  const url = serverBackendUrl();
  const values = await params;
  const handle = values.handle.toLowerCase();
  const slug = values.slug.toLowerCase();
  if (!url || ![handle, slug].every((s) => /^[a-z0-9-]{1,60}$/.test(s))) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const client = new ConvexHttpClient(url, { fetch: (input, init) => fetch(input, { ...init, signal: controller.signal, cache: "no-store" }) });
    const page = await client.query(api.bookingPublic.page, { handle, slug });
    if (!page) return null;
    const copy = page.definition.steps.find((step: StepDef) => step.id === "location")?.copy;
    const action = page.definition.behavior.mode === "instant" ? "Book online" : "Request a quote";
    const preview = {
      handle,
      slug,
      name: page.company.name,
      action,
      heading: copy?.title || action,
      description: [copy?.title, copy?.subtitle].filter(Boolean).join(" ") || action,
      hero: page.heroUrl,
      logo: page.company.logoUrl,
      color: page.definition.theme.useCompanyBrand ? page.company.brandColor : page.definition.theme.brandColor,
    };
    // Apps keep a preview image by its address. A new address after a rebrand makes them fetch the new one.
    const version = createHash("sha256").update(JSON.stringify([preview.name, preview.heading, preview.action, preview.color, preview.logo])).digest("hex").slice(0, 12);
    return { ...preview, version };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
