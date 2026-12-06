"use client";

import Link from "next/link";

import { buttonVariants } from "@/components/ui/button-variants";
import { teachPath } from "@/lib/app/knowledge";

/** Answers a question Selestial couldn't. Replaced by an inline answer in the knowledge-improvement phase. */
export function GapAnswer({ reviewId, question }: { reviewId: string; question: string }) {
  void reviewId;
  void question;
  return (
    <Link href={teachPath("write")} className={buttonVariants({ variant: "primary", size: "sm" })}>
      Write the answer
    </Link>
  );
}
