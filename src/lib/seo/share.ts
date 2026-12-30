/**
 * What a shared link to a page shows: the page's own title and description, on the site's picture. A page that sets its
 * own Open Graph words replaces the layout's whole card, picture included, so everything the card needs is given here.
 */
import type { Metadata } from "next";

import { APP_NAME } from "../constants";
import { TAGLINE } from "../marketing/content";

/** The site's picture: src/app/opengraph-image.tsx, at its own size and with its own words. */
const IMAGE = { url: "/opengraph-image", width: 1200, height: 630, type: "image/png", alt: `${APP_NAME}: ${TAGLINE}` };

export function pageMetadata({ title, description, path }: { title: string; description: string; path: string }): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, url: path, siteName: APP_NAME, locale: "en_US", type: "website", images: [IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [IMAGE] },
  };
}
