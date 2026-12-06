"use client";

import { useQuery } from "convex/react";

import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { api } from "../../../convex/_generated/api";

/**
 * On the presenter demo, every link page (a cleaner's offer, a customer's quote) says it is a demo page: the
 * company is fictional and nothing done here reaches a real person or moves real money. The backend decides
 * (api.presenter.status); anywhere else this shows nothing and, off a demo build, asks nothing.
 */
export function LinkPageDemoStrip() {
  const status = useQuery(api.presenter.status, presenterDemoBuild() ? {} : "skip");
  if (status?.state !== "demo") return null;
  return (
    <div role="status" className="border-b border-amber-300/60 bg-amber-50 px-4 py-1 text-center text-xs text-amber-950">
      <span className="font-semibold">Demo page.</span> Fictional company: nothing here reaches a real person or moves real money.
    </div>
  );
}
