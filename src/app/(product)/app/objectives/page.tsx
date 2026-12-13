import type { Metadata } from "next";

import { ObjectivesList } from "@/components/app/objectives/list";

export const metadata: Metadata = { title: "Objectives" };

export default function Page() {
  return <ObjectivesList />;
}
