import Image from "next/image";

import { ChatIcon } from "@/components/icons";
import { cn } from "@/lib/utils";

/**
 * How a logo sits on its tile.
 * mark: a symbol, with room around it (most logos).
 * wide: a wordmark, given more of the tile so it can be read.
 * tile: an app icon that is already a tile (its own background), filling the whole tile.
 */
type Fit = "mark" | "wide" | "tile";

type Mark = { kind: "file"; file: string; fit: Fit } | { kind: "glyph" };

const mark = (file: string, fit: Fit = "mark"): Mark => ({ kind: "file", file, fit });

/**
 * Which logo each integration (by id, see src/lib/app/integrations.ts) shows. The files are in
 * public/integrations, one per brand, in the brand's own colours. To use a different version of a logo,
 * replace its file. docs/integrations/00-plan.md says where each one came from.
 */
const MARKS: Record<string, Mark> = {
  stripe: mark("stripe.svg"),
  square: mark("square.svg"),
  "quickbooks-payments": mark("quickbooks.svg"),
  paypal: mark("paypal.svg"),
  "google-local-services-ads": mark("google.svg"),
  "google-ads": mark("google-ads.svg"),
  "meta-lead-ads": mark("meta.svg"),
  // The companies themselves, where a screen is about the ad network or the sign-in rather than one tool.
  meta: mark("meta.svg"),
  google: mark("google.svg"),
  "google-address": mark("google-maps.svg"),
  "google-maps-travel": mark("google-maps.svg"),
  "google-drive": mark("google-drive.svg"),
  "google-sheets": mark("google-sheets.svg"),
  "google-calendar": mark("google-calendar.svg"),
  gmail: mark("gmail.svg"),
  "google-business-profile": mark("google.svg"),
  outlook: mark("outlook.svg"),
  onedrive: mark("onedrive.svg"),
  yelp: mark("yelp.svg"),
  "facebook-reviews": mark("facebook.svg"),
  "texting-number": { kind: "glyph" },
  quo: mark("quo.png", "tile"),
  highlevel: mark("highlevel.png", "tile"),
  "quickbooks-online": mark("quickbooks.svg"),
  xero: mark("xero.svg"),
  ziprecruiter: mark("ziprecruiter.png", "tile"),
  jobber: mark("jobber.png", "tile"),
  "housecall-pro": mark("housecall-pro.png"),
  // Jobber and Housecall Pro are kept only for companies that connected them before connections were retired, and
  // for where imported records came from. The same marks under the names other lists use: the public site's Google
  // Maps line, and the import source ids of tutorials (convex/lib/tutorials/catalog.ts).
  "google-maps": mark("google-maps.svg"),
  housecall_pro: mark("housecall-pro.png"),
  // Assistants a person signs in to connect, by the name Selestial gives them (convex/lib/mcp/clients.ts).
  Claude: mark("claude.png", "tile"),
  "Claude Code": mark("claude.png", "tile"),
};

/** The logo file in public/integrations for this id, or null. The texting number is Selestial's own and has a glyph instead. */
export function logoFile(id: string): string | null {
  const found = MARKS[id];
  return found?.kind === "file" ? found.file : null;
}

const BOX = { xs: "size-5 rounded-[5px]", sm: "size-6 rounded-md", md: "size-9 rounded-lg", lg: "size-11 rounded-xl", xl: "size-14 rounded-2xl" } as const;
const GLYPH = { xs: "size-3", sm: "size-3.5", md: "size-5", lg: "size-6", xl: "size-7" } as const;
const FIT: Record<Fit, string> = { mark: "size-[58%] object-contain", wide: "size-[88%] object-contain", tile: "size-full object-cover" };

/**
 * An integration's logo on a white tile, so a brand's colours read the same in light and dark. Decorative:
 * the integration's name is always written beside it.
 */
export function IntegrationMark({ id, size = "md", className }: { id: string; size?: keyof typeof BOX; className?: string }) {
  const found = MARKS[id];
  return (
    <span className={cn("flex shrink-0 items-center justify-center overflow-hidden border border-black/10 bg-white shadow-sm", BOX[size], className)} aria-hidden data-fixed-colors data-integration-mark={id}>
      {found?.kind === "file" ? (
        // The files are small and fixed, so there is nothing for the image optimizer to do, and loading them
        // at once means a logo is never blank when its card scrolls into view.
        <Image src={`/integrations/${found.file}`} alt="" width={64} height={64} unoptimized loading="eager" className={FIT[found.fit]} />
      ) : (
        <ChatIcon className={cn("text-brand-500 dark:text-brand-300", GLYPH[size])} />
      )}
    </span>
  );
}

/** Whose logo a line of words is about ("Meta ads to your booking page", "google · cpc", "Facebook"), or null for anyone else's. Pure. */
export function brandOf(words: string): string | null {
  if (/google business/i.test(words)) return "google-business-profile";
  if (/\bgoogle\b/i.test(words)) return "google";
  if (/\b(meta|facebook|instagram|fb|ig)\b/i.test(words)) return "meta";
  return null;
}

/** Google's or Meta's logo before words that name one of them, and nothing before words that don't. */
export function BrandMark({ words, size = "xs", className }: { words: string; size?: keyof typeof BOX; className?: string }) {
  const id = brandOf(words);
  return id ? <IntegrationMark id={id} size={size} className={className} /> : null;
}
