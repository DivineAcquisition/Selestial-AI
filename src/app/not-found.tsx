import type { Metadata } from "next";
import Link from "next/link";

import { AURA_DARK, Star } from "@/components/app/billing/paywall-art";
import { Logo } from "@/components/brand/logo";

export const metadata: Metadata = { title: "Page not found", robots: { index: false } };

/** An address that leads nowhere: the ads' dark aura with a few stars, and the way back. */
export default function NotFound() {
  return (
    <main className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-[#06051A] px-5 py-16 text-center text-white">
      <div aria-hidden className="absolute -inset-[15%] -z-10 blur-[40px]" style={{ background: AURA_DARK }} />
      <Star className="top-[18%] left-[14%] size-6 text-white/90 drop-shadow-[0_0_14px_rgba(255,255,255,0.8)]" />
      <Star className="top-[28%] right-[16%] size-10 text-white drop-shadow-[0_0_18px_rgba(255,255,255,0.8)]" />
      <Star className="bottom-[24%] left-[24%] size-2.5 text-white/70" />
      <Star className="right-[28%] bottom-[18%] size-3 text-white/75" />
      <div className="max-w-md">
        <Link href="/" aria-label="Selestial home" className="inline-flex rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
          <Logo className="text-white" />
        </Link>
        <p className="mt-10 text-xs font-semibold tracking-[0.16em] text-white/60 uppercase">404</p>
        <h1 className="mt-2 font-heading text-4xl leading-tight font-bold tracking-tight">
          This page{" "}
          <span className="bg-[linear-gradient(95deg,#D6CCFF,#9A88FC_50%,#C3B6FE)] bg-clip-text text-transparent">isn&apos;t here.</span>
        </h1>
        <p className="mt-3 text-[15px] leading-relaxed text-white/75">The link may be out of date, or the page may have moved.</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-4 text-sm font-medium">
          <Link href="/" className="inline-flex h-11 items-center rounded-xl bg-white px-5 font-semibold text-[#2A1C78] hover:bg-[#F3EFFF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            Go to the home page
          </Link>
          <Link href="/app" className="text-[#C3B6FE] underline-offset-4 hover:underline">
            Open your workspace
          </Link>
        </div>
      </div>
    </main>
  );
}
