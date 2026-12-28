import type { Metadata } from "next";

import { linkOrigin, publishedPreview, type BookingRoute } from "./public-preview";

/**
 * How a shared booking link looks in a text, an email or a post: the company's own name, words and picture, from the
 * published page. A form that isn't published says nothing about the company, and never shows Selestial's own art.
 */
export async function generateMetadata(route: BookingRoute): Promise<Metadata> {
  const page = await publishedPreview(route);
  if (!page) {
    const title = "Online booking";
    const description = "This booking page isn't available right now.";
    return { title: { absolute: title }, description, applicationName: null, openGraph: { type: "website", title, description, images: [] }, twitter: { card: "summary", title, description, images: [] } };
  }
  const title = `${page.name} · ${page.action}`;
  const address = new URL(`/b/${page.handle}/${page.slug}`, linkOrigin()).href;
  // The company's photo as it is; otherwise a card drawn from its name, logo and color (./share).
  const image = page.hero ? { url: page.hero, alt: title } : { url: `${address}/share?v=${page.version}`, width: 1200, height: 630, type: "image/png", alt: title };
  return {
    title: { absolute: title },
    description: page.description,
    applicationName: page.name,
    openGraph: { type: "website", siteName: page.name, title, description: page.description, url: address, images: [image] },
    twitter: { card: "summary_large_image", title, description: page.description, images: [image] },
  };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
