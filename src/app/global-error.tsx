"use client";

import { failureReference } from "@/lib/app/failure-reference";

/** Last resort if the root layout itself failed. Avoid relying on any provider, font or stylesheet. */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const reference = failureReference(error);
  return (
    <html lang="en">
      <head><title>Selestial | Page unavailable</title><meta name="referrer" content="no-referrer" /></head>
      <body style={{ fontFamily: "system-ui, sans-serif", color: "#211a35", background: "#f8f9fc" }}>
        <main style={{ margin: "12vh auto", maxWidth: 420, padding: 24 }}>
          <h1>Selestial couldn’t load</h1>
          <p role="alert">Check your connection and try again. If this keeps happening, email <a href="mailto:support@selestial.io">support@selestial.io</a>.</p>
          {reference ? <p>Support reference {reference}</p> : null}
          <button type="button" onClick={() => retry()} style={{ border: 0, borderRadius: 12, background: "#6838ef", color: "white", font: "inherit", padding: "12px 20px" }}>Try loading again</button>
        </main>
      </body>
    </html>
  );
}
