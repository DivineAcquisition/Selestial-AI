import type { Metadata } from "next";

import { KeyHealthPage } from "@/components/staff/key-health";

export const metadata: Metadata = { title: "Key health" };

export default function Page() {
  return <KeyHealthPage />;
}
