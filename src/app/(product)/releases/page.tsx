import type { Metadata } from "next";

import { ReleaseQueue } from "@/components/hq/releases/queue";

export const metadata: Metadata = { title: "Release notes" };

export default function Page() {
  return <ReleaseQueue />;
}
