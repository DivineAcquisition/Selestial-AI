import type { Metadata } from "next";
import { SITE_ORIGIN } from "@/lib/constants";
import { publishedPreview, type BookingRoute } from "./public-preview";

export async function generateMetadata(route: BookingRoute): Promise<Metadata> {
  const page = await publishedPreview(route);
  const title = page ? `${page.name} · ${page.action}` : "Online booking";
  const description = page?.description ?? "Open this page to check booking availability.";
  const images = page ? [{
    url: page.image || new URL(`/b/${page.handle}/${page.slug}/share`, process.env.LINK_ORIGIN?.trim() || SITE_ORIGIN).href,
    alt: title,
  }] : [];
  return {
    title: { absolute: title }, description, applicationName: page?.name ?? null,
    openGraph: { type: "website", siteName: page?.name, title, description, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
