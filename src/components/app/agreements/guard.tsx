"use client";

import { EmptyState } from "@/components/app/agentic";
import { Guard } from "@/components/app/settings/guard";

/** A document that is not there, or that this role may not see, reads the same: not available. */
export function AgreementGuard({ children }: { children: React.ReactNode }) {
  return (
    <Guard
      fallback={() => (
        <EmptyState title="This isn't available" detail={<>The agreement doesn&apos;t exist, or your role doesn&apos;t include it. If you think it should, ask the company&apos;s Owner.</>} />
      )}
    >
      {children}
    </Guard>
  );
}
