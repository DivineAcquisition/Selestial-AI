import type { Metadata } from "next";

import { LearningPanel } from "@/components/staff/learning";

export const metadata: Metadata = { title: "Learning" };

export default function Page() {
  return <LearningPanel />;
}
