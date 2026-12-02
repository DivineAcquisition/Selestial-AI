import { META_DISCLAIMER } from "@/lib/campaign/ai-team";
import { cn } from "@/lib/utils";

/** Meta's ad landing-page disclaimer, in the footer of every page on the access host. */
export function MetaDisclaimer({ className }: { className?: string }) {
  return <p className={cn("text-[11px] leading-relaxed text-muted-foreground", className)}>{META_DISCLAIMER}</p>;
}
