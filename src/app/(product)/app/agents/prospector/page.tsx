import type { Metadata } from "next";

import { ProspectorHome } from "@/components/app/prospector/home";

export const metadata: Metadata = { title: "Prospector" };

/** Prospector's opening screen: campaigns first (docs/prospector/05-campaigns.md); the Overview for companies set up before them. */
export default function Page() {
  return <ProspectorHome />;
}
