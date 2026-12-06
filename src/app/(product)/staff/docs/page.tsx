import type { Metadata } from "next";

import { DocsAdmin } from "@/components/staff/docs";

export const metadata: Metadata = { title: "Documentation" };

export default function Page() {
  return <DocsAdmin />;
}
