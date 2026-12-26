"use client";

/**
 * "Watch Demo": opens the product film (src/lib/demo/video.ts AI_TEAM_VSL, the one at the top of access.selestial.io)
 * in a popup. It stays a link to the homepage walkthrough, so it still leads somewhere without JavaScript or in a new
 * tab. The popup and the player's scripts load only once someone asks for them; closing it stops the film.
 */
import dynamic from "next/dynamic";
import { useRef, useState, type MouseEvent } from "react";

import { outlineCta } from "@/components/marketing/cta-shape";
import { Button } from "@/components/ui/button";

const DemoFilm = dynamic(() => import("./demo-film").then((mod) => mod.DemoFilm), { ssr: false });

type Props = { href: string; children: string } & ({ look: "button"; position: string } | { look: "link"; className: string });

export function WatchDemo({ href, children, ...shape }: Props) {
  const link = useRef<HTMLAnchorElement>(null);
  const [asked, setAsked] = useState(false);
  const [open, setOpen] = useState(false);
  const watch = (event: MouseEvent) => {
    // A new tab or window follows the link, as any link does.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setAsked(true);
    setOpen(true);
  };
  return (
    <>
      {shape.look === "button" ? (
        <Button variant="outline" size="xl" className={outlineCta} render={<a ref={link} href={href} onClick={watch} aria-haspopup="dialog" data-cta-position={shape.position} />}>
          {children}
        </Button>
      ) : (
        <a ref={link} href={href} onClick={watch} aria-haspopup="dialog" className={shape.className}>
          {children}
        </a>
      )}
      {asked ? <DemoFilm open={open} onOpenChange={setOpen} returnTo={link} /> : null}
    </>
  );
}
