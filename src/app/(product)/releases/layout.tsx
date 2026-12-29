import type { Metadata } from "next";

import { Hq } from "@/components/hq/frame";

export const metadata: Metadata = { title: { default: "Release notes", template: "%s · Selestial HQ" } };

export default function ReleasesLayout({ children }: { children: React.ReactNode }) {
  return <Hq>{children}</Hq>;
}
