import "server-only";
import { ConvexHttpClient } from "convex/browser";
import { connection } from "next/server";
import type { StepDef } from "../../../../../convex/lib/booking/definition";
import { convexUrl } from "@/lib/app/config";
import { api } from "../../../../../convex/_generated/api";

export type BookingRoute = { params: Promise<{ handle: string; slug: string }> };

/** Public published data only. Neither a session nor a draft should ever affect a share card. */
export async function publishedPreview({ params }: BookingRoute) {
  await connection();
  const url = convexUrl();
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
    return { handle, slug, name: page.company.name, action, heading: copy?.title || action, description: copy?.subtitle || copy?.title || action, image: page.heroUrl || page.company.logoUrl, color: page.definition.theme.useCompanyBrand ? page.company.brandColor : page.definition.theme.brandColor };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
