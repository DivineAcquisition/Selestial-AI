"use client";

/**
 * An ad as the customer will see it, wherever Marketing shows a campaign (docs/marketing/03-pages.md). The words and the picture
 * are the campaign's own. Where there is no picture yet, a drawing of the kind of place it is about stands in, and
 * says so: a drawing is never passed off as the company's work.
 */
import type { ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Search } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { Channel, ServiceKind } from "../../../../convex/lib/marketing/spec";
import type { CampaignRow } from "./shared";

export type Ad = NonNullable<CampaignRow["ad"]>;
type Picture = Ad["picture"];
export type Room = "kitchen" | "living" | "bath" | "move" | "window" | "office" | "search";

const ROOM: Record<ServiceKind, Room> = { residential_recurring: "living", residential_one_time: "kitchen", move_in_out: "move", commercial: "office", office: "office", short_term_rental: "bath" };
/** The drawing for a campaign with no picture. A search ad has no picture at all, so it is always drawn as a search. */
export const roomFor = (channel: Channel | null | undefined, serviceKind?: ServiceKind | null): Room => (channel === "google_search" || channel === "google_lsa" ? "search" : serviceKind ? ROOM[serviceKind] : "kitchen");

/** Which kind of work a campaign is about, as far as its goal says it. The lists carry the goal, not the service. */
export const roomOfGoal = (channel: Channel | null, goal: CampaignRow["goal"]): Room =>
  roomFor(channel, goal === "more_recurring" ? "residential_recurring" : goal === "commercial_accounts" ? "commercial" : goal === "rental_hosts" ? "short_term_rental" : "residential_one_time");

/** Fills its box. `quiet` leaves out the words on the picture, for a thumbnail that is only a mark. */
export function AdPicture({ picture, room, quiet, className }: { picture: Picture; room: Room; quiet?: boolean; className?: string }) {
  const tag = quiet ? null : picture ? (picture.generated ? "AI generated" : null) : room === "search" ? null : "No picture yet";
  return (
    <span className={cn("relative block overflow-hidden bg-brand-soft", className)}>
      {picture?.video ? (
        <video src={picture.url} muted playsInline preload="metadata" className="size-full object-cover" aria-label={quiet ? undefined : picture.label} aria-hidden={quiet || undefined} />
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- stored files and small drawings, sized by the box
        <img src={picture?.url ?? `/art/rooms/${room}.svg`} alt={picture && !quiet ? picture.label : ""} className="size-full object-cover" loading="lazy" />
      )}
      {tag ? <span className="absolute bottom-2 left-2 rounded-full bg-white px-2 py-0.5 text-2xs font-semibold text-[#2a1a55] dark:bg-[#1d1833] dark:text-[#ece6ff]">{tag}</span> : null}
    </span>
  );
}

const THUMB = { sm: "size-11 rounded-xl", md: "size-14 rounded-2xl", lg: "size-24 rounded-[1.25rem] sm:size-28" } as const;
export function AdThumb({ picture, room, size = "md", className }: { picture: Picture; room: Room; size?: keyof typeof THUMB; className?: string }) {
  return <AdPicture quiet picture={picture} room={room} className={cn("shrink-0", THUMB[size], className)} />;
}

const nothing = (words: string) => <span className="text-[#6b6381] italic">{words}</span>;

/** White in both themes: it is a picture of someone else's app, not a card of ours. */
const frame = "w-full max-w-[21.5rem] overflow-hidden rounded-[1.4rem] bg-white text-left text-[#17102b] shadow-[0_26px_46px_-26px_rgb(20_8_70/.65),0_0_0_1px_rgb(60_35_140/.08)]";

/** A post or an ad on Facebook or Instagram, as it reads there. */
function SocialAd({ name, ad, room, sponsored }: { name: string; ad: Ad; room: Room; sponsored: boolean }) {
  return (
    <>
      <span className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
        <span aria-hidden className="grid size-9 place-items-center rounded-full bg-[#0d7d6f] text-sm font-bold text-white">
          {name.slice(0, 1).toUpperCase()}
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-sm font-semibold">{name}</span>
          <span className="block text-xs text-[#665e7c]">{sponsored ? "Sponsored" : "Just now"}</span>
        </span>
      </span>
      <span className="line-clamp-4 px-4 pb-3 text-sm leading-snug whitespace-pre-line [overflow-wrap:anywhere]">{ad.text || nothing("The words of the ad go here.")}</span>
      <AdPicture picture={ad.picture} room={room === "search" ? "kitchen" : room} className="aspect-[4/3] w-full" />
      {sponsored ? (
        <span className="flex items-center gap-3 bg-[#f5f2fb] px-4 py-3">
          <span className="line-clamp-2 min-w-0 flex-1 text-base leading-tight font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{ad.headline || nothing("Headline")}</span>
          <span className="shrink-0 rounded-xl bg-[#e4ddf5] px-3 py-2 text-sm font-semibold">{ad.button ?? "Button"}</span>
        </span>
      ) : null}
    </>
  );
}

/** A text ad in Google's results. Google decides the final mix of headlines; this is the first of each. */
function SearchAd({ ad }: { ad: Ad }) {
  return (
    <span className="block p-4 sm:p-5">
      <span className="flex h-10 items-center gap-2.5 rounded-full px-3.5 text-sm ring-1 ring-[#d9d2ea] ring-inset">
        <Search aria-hidden className="size-4 shrink-0 text-[#5729d2]" />
        <span className="truncate">{ad.keyword || nothing("What people search for")}</span>
      </span>
      <span className="mt-4 block truncate text-xs text-[#4d4563]">
        <b className="font-semibold text-[#17102b]">Sponsored</b> {ad.host || "your booking page"}
      </span>
      <span className="mt-1 line-clamp-2 text-lg leading-tight font-medium tracking-[-0.02em] text-[#2437b8] [overflow-wrap:anywhere]">{ad.headline || nothing("Headline")}</span>
      <span className="mt-1.5 line-clamp-3 text-sm leading-snug text-[#4d4563] [overflow-wrap:anywhere]">{ad.description || nothing("Description")}</span>
    </span>
  );
}

/** What the customer sees. The caption says what kind of ad it is, and that it is a preview. */
export function AdPreview({ channel, ad, room, className, caption = true }: { channel: Channel | null | undefined; ad: Ad; room: Room; className?: string; caption?: boolean }) {
  const { name } = useCompany();
  const kind = channel === "google_search" ? "Google Search" : channel === "google_lsa" ? "Google Local Services" : channel === "organic" ? "Post" : "Facebook and Instagram";
  return (
    <figure className={cn("grid w-full justify-items-center gap-2.5", className)}>
      <span data-fixed-colors data-ad-preview={channel ?? "none"} className={frame}>
        {channel === "google_lsa" ? (
          <span className="block p-5 text-sm leading-snug">Google builds this ad from your business profile, your reviews and its own checks. There are no words to write.</span>
        ) : channel === "google_search" ? (
          <SearchAd ad={ad} />
        ) : (
          <SocialAd name={name} ad={ad} room={room} sponsored={channel !== "organic"} />
        )}
      </span>
      {caption ? <figcaption className="text-xs opacity-80">{kind}, as customers will see it</figcaption> : null}
    </figure>
  );
}

/** The soft ground an ad stands on beside a form. */
export function AdStage({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("grid place-items-center rounded-[1.75rem] bg-[linear-gradient(160deg,#efe8ff,#c9b5ff)] px-4 py-7 text-[#2a1a55] dark:bg-[linear-gradient(160deg,#392a6b,#231a45)] dark:text-white", className)}>{children}</div>;
}

/** Where a campaign stands, in the words the person acts on. The platform's own word is never used here. */
export const STANDING: Record<CampaignRow["state"], { words: string; tone: string; press: string }> = {
  in_review: { words: "Waiting for your yes", tone: "bg-[#fff0d2] text-[#7a4600] dark:bg-[#40301a] dark:text-[#ffd79a]", press: "Read it" },
  approved: { words: "Ready to launch", tone: "bg-[#efe9ff] text-[#4f26c6] dark:bg-[#33265f] dark:text-[#dacbff]", press: "Launch" },
  draft: { words: "Draft", tone: "bg-[#efecf6] text-[#544c69] dark:bg-[#2a273b] dark:text-[#cdc7dc]", press: "Finish" },
  launched: { words: "Launched by you", tone: "bg-[#dcf5e9] text-[#0b6a50] dark:bg-[#15382f] dark:text-[#7fe0ba]", press: "Open" },
  ended: { words: "Ended", tone: "bg-[#efecf6] text-[#544c69] dark:bg-[#2a273b] dark:text-[#cdc7dc]", press: "Open" },
  archived: { words: "Archived", tone: "bg-[#efecf6] text-[#544c69] dark:bg-[#2a273b] dark:text-[#cdc7dc]", press: "Open" },
};
export function Standing({ state, className }: { state: CampaignRow["state"]; className?: string }) {
  const look = STANDING[state];
  return <span className={cn("inline-flex h-7 items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap", look.tone, className)}>{look.words}</span>;
}
