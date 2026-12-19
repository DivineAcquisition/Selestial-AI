import type { Metadata } from "next";

import { ProspectorGuide } from "@/components/app/prospector/guide";

export const metadata: Metadata = { title: "Send your first campaign · Prospector" };

export default function Page() {
  return <ProspectorGuide />;
}
