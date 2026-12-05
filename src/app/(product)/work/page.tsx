import type { Metadata } from "next";

import { MyWorkIndex } from "@/components/cleaner/my-work";

export const metadata: Metadata = { title: "My Work · Selestial" };

export default function Page() {
  return <MyWorkIndex />;
}
