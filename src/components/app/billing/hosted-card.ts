"use client";

import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { messageOf } from "@/lib/app/request-error";

/**
 * Stripe's hosted card page, for when the card form on the page can't be used. Opening it creates a billing intent;
 * this follows that intent to its link and goes there, and says so when it can't, instead of doing nothing.
 */
export function useHostedCardPage(companyId: Id<"companies">) {
  const portal = useMutation(api.billing.openBillingPortal);
  const [intentId, setIntentId] = useState<Id<"billingIntents"> | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const intent = useQuery(api.billing.intent, intentId ? { companyId, intentId } : "skip");
  const went = useRef(false);
  useEffect(() => {
    if (!intent?.url || went.current) return;
    went.current = true;
    window.location.assign(intent.url);
  }, [intent?.url]);
  const open = useCallback(() => {
    setFailed(null);
    went.current = false;
    portal({ companyId, purpose: "payment_method" }).then(
      (id) => setIntentId(id as Id<"billingIntents">),
      (caught: unknown) => setFailed(messageOf(caught)),
    );
  }, [companyId, portal]);
  const waiting = intentId !== null && !intent?.url && !intent?.problem && !failed;
  return { open, waiting, problem: failed ?? intent?.problem ?? null, url: intent?.url ?? null };
}
