import type { Metadata } from "next";

import { LaunchScreen } from "@/components/app/setup/launch/screen";

export const metadata: Metadata = { title: "Review and launch" };

export default function Page() {
  return <LaunchScreen />;
}
