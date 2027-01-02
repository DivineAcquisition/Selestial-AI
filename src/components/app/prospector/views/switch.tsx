"use client";

/** The five views for a company they are on for, and what was there before for everyone else (docs/prospector/08-five-views.md). */
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";

import { RowsWaiting } from "./parts";

export function ViewsSwitch({ on, off }: { on: ReactNode; off: ReactNode }) {
  return useCompany().prospectorViews ? on : off;
}

/** A page only the five views have, opened where they are off: the page it came from, so a link someone was sent still leads somewhere. */
export function InsteadOf({ to }: { to: string }) {
  const router = useRouter();
  useEffect(() => router.replace(to), [router, to]);
  return <RowsWaiting label="Opening" />;
}
