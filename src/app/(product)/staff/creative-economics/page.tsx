import type { Metadata } from "next";

import { CreativeEconomics } from "@/components/staff/creative-economics";

export const metadata: Metadata = { title: "Creative economics" };

export default function Page() {
  return <CreativeEconomics />;
}
