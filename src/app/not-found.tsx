import type { Metadata } from "next";
import Link from "next/link";

import { Logo } from "@/components/brand/logo";
import { MissingHouseArt } from "@/components/marketing/town-art";
import { buttonClasses } from "@/components/ui/button-variants";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

/** An address that leads nowhere: an empty plot on the site's own street, and the way back. */
export default function NotFound() {
  return (
    <main data-site-glass className="glass-canvas flex min-h-dvh flex-col justify-between overflow-hidden text-center">
      <div className="mx-auto w-full max-w-lg px-5 pt-14 pb-10 sm:pt-20">
        <Link href="/" aria-label="Selestial home" className="inline-flex rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6838ef]">
          <Logo />
        </Link>
        <h1 className="mt-10 font-heading text-4xl leading-tight tracking-[-0.03em] text-strong sm:text-5xl">
          This page <span className="text-brand-600">isn&apos;t here.</span>
        </h1>
        <p className="mt-4 text-base leading-relaxed text-muted-foreground">The link may be out of date, or the page may have moved.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link href="/" className={buttonClasses({ variant: "gradient", size: "lg" })}>
            Go to the home page
          </Link>
          <Link href="/app" className={buttonClasses({ variant: "outline", size: "lg" })}>
            Open your workspace
          </Link>
        </div>
      </div>
      <MissingHouseArt />
    </main>
  );
}
