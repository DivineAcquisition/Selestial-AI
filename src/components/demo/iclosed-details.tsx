"use client";

/**
 * iClosed's call-confirmation widget on the pre-call page (docs/sales/acquisition.md, "Pre-call page").
 *
 *   The official embed: <div class="call-details-widget" data-url="https://app.iclosed.io/embed"> at 340px, with
 *   https://app.iclosed.io/assets/widget.js. It reads the booking context iClosed adds to this page's address when
 *   the event's confirmation page is "Redirect to an external URL" (invitee_uuid, event_type_uuid, event_start_time …),
 *   so this page keeps that query untouched for it and adds none of its own. That query carries the invitee's name and
 *   email, so the page is never tracked (src/lib/consent/pages.ts), sends no referrer and is never cached or indexed.
 *   The script tag is added once; a second mount replaces it rather than adding another.
 */
import { useEffect, useRef, useState } from "react";

import { ICLOSED_CALL_DETAILS_URL, ICLOSED_WIDGET_SCRIPT } from "../../../convex/lib/prospects/calendar";

export function IclosedCallDetails() {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  useEffect(() => {
    const node = box.current;
    if (!node) return;
    const ready = () => node.querySelector("iframe") !== null;
    const observer = new MutationObserver(() => ready() && setState("ready"));
    observer.observe(node, { childList: true, subtree: true });
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${ICLOSED_WIDGET_SCRIPT}"]`);
    existing?.remove();
    const tag = document.createElement("script");
    tag.src = ICLOSED_WIDGET_SCRIPT;
    tag.async = true;
    tag.addEventListener("error", () => setState("failed"));
    document.body.appendChild(tag);
    const timeout = window.setTimeout(() => !ready() && setState("failed"), 15000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timeout);
    };
  }, []);
  return (
    <section aria-labelledby="call-details-title" className="grid gap-3">
      <h2 id="call-details-title" className="sr-only">
        Your appointment
      </h2>
      <div className="relative overflow-hidden rounded-3xl border border-border bg-white">
        {state !== "ready" ? (
          <p role="status" className="absolute inset-0 grid place-items-center px-6 text-center text-sm text-muted-foreground">
            {state === "failed" ? "Your appointment details didn’t load here. Your confirmation email from the calendar has the time and the links to change it." : "Loading your appointment…"}
          </p>
        ) : null}
        <div ref={box} className="call-details-widget w-full" data-url={ICLOSED_CALL_DETAILS_URL} style={{ width: "100%", height: "340px" }} />
      </div>
    </section>
  );
}
