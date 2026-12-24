import Link from "next/link";

import { MissingArt } from "@/components/brand/illustrations";

export default function DocsNotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center sm:px-8">
      <MissingArt className="mx-auto mb-6 max-w-[200px]" />
      <h1 className="font-display text-2xl font-semibold text-strong">This guide isn’t available</h1>
      <p className="mt-2 text-muted-foreground">It may have been retired or not published yet. Search the docs, or start from an overview.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-3 text-sm font-medium">
        <Link href="/using-selestial" className="text-brand-300 underline underline-offset-4">
          Using Selestial
        </Link>
        <Link href="/developers" className="text-brand-300 underline underline-offset-4">
          Developers
        </Link>
      </div>
    </div>
  );
}
