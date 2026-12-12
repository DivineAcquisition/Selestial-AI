/**
 * Opening a tab after a request finishes is blocked by Safari and others: the click no longer counts as the
 * person's own, so nothing happens and the button looks broken. And `window.open(url, "_blank", "noopener")` always
 * returns null, so a blocked tab can't even be noticed.
 *
 * So the tab is opened during the click, empty and cut off from this page (opener = null, as noopener would), and
 * pointed at the address once it is known. If the browser refused even that, the address opens in this tab.
 */
export function blankTab() {
  const tab = typeof window === "undefined" ? null : window.open("", "_blank");
  if (tab) tab.opener = null;
  return {
    /** False when the browser refused the tab: `go` would then leave this page. */
    opened: Boolean(tab),
    go(url: string) {
      if (tab && !tab.closed) tab.location.href = url;
      else window.location.assign(url);
    },
    close() {
      tab?.close();
    },
  };
}

/** Opens a tab now and sends it to the address `load` returns. Nothing to open, or a failure, closes it again. */
export async function openInNewTab(load: () => Promise<string | null | undefined>): Promise<boolean> {
  const tab = blankTab();
  let url: string | null | undefined;
  try {
    url = await load();
  } catch (error) {
    tab.close();
    throw error;
  }
  if (!url) {
    tab.close();
    return false;
  }
  tab.go(url);
  return true;
}
