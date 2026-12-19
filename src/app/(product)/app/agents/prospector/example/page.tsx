import type { Metadata } from "next";

import { ProspectorExample } from "@/components/app/prospector/example";

export const metadata: Metadata = { title: "Example campaign · Prospector" };

/** A worked example built from fixtures: no credits, no search, nothing sent. */
export default function Page() {
  return <ProspectorExample />;
}
