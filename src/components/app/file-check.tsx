/**
 * What the file intake says about an uploaded file (convex/lib/files/intake.ts), in a few words. It never
 * says a file is safe: "Ready" means it passed the type check (and the virus check, if one is set up), and
 * the hover text says plainly when no virus check ran.
 */
export type FileCheck = { status: string; words: string; usable: boolean } | null | undefined;

export function FileCheckNote({ check }: { check: FileCheck }) {
  if (!check) return null;
  const tone = check.usable ? "text-muted-foreground" : "text-destructive-foreground";
  const title = check.status === "not_scanned" ? "Its type was checked. No virus check is set up, so it was not scanned." : check.status === "clean" ? "Its type was checked and the virus check found nothing." : undefined;
  return (
    <span className={`text-xs ${tone}`} title={title} role={check.usable ? undefined : "status"}>
      {" · "}
      {check.words}
    </span>
  );
}
