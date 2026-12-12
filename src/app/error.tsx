"use client";

import { Recovery } from "@/components/app/recovery";

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Recovery error={error} retry={retry} />;
}
