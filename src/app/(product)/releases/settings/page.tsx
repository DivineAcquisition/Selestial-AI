import type { Metadata } from "next";

import { ReleaseSettingsPage } from "@/components/hq/releases/settings";

export const metadata: Metadata = { title: "News settings" };

export default function Page() {
  return <ReleaseSettingsPage />;
}
