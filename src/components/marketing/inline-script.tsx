/**
 * A script that runs while the HTML is parsed, before the first paint (Next's "preventing flash before hydration"
 * guide). It is plain text on the client, so React doesn't warn about rendering a script.
 */
export function InlineScript({ html }: { html: string }) {
  return <script type={typeof window === "undefined" ? "text/javascript" : "text/plain"} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: html }} />;
}
