import type { Metadata } from "next";

import { ObjectivesScreen } from "@/components/app/objectives/list";

export const metadata: Metadata = { title: "Objectives" };

export default function Page() {
  return <ObjectivesScreen />;
}
