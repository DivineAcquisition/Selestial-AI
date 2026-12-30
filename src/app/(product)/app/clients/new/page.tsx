import type { Metadata } from "next";

import { NewClientScreen } from "@/components/app/clients/add-client";

export const metadata: Metadata = { title: "New client" };

export default function Page() {
  return <NewClientScreen />;
}
