"use client";

import { ConvexProvider, ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";

import { convexUrl } from "@/lib/app/config";

let client: ConvexReactClient | null = null;

/** The live record for the demo confirmation page. No sign-in: the confirmation key is the only thing that opens it. */
export function DemoProviders({ children, unavailable }: { children: ReactNode; unavailable: ReactNode }) {
  const url = convexUrl();
  if (!url) return <>{unavailable}</>;
  client ??= new ConvexReactClient(url);
  return <ConvexProvider client={client}>{children}</ConvexProvider>;
}
