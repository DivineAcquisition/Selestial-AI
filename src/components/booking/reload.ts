/**
 * What a booking page does when a piece of its own code is lost on the way, before any of that code can help. Plain script in
 * the page's HTML (src/app/b/layout.tsx).
 *
 *  - A lost piece: the page loads itself again, once a minute at most, and waits for the connection when there is none.
 *  - "Reload the page" (`data-bk-reload`): heard on the window, because React, still waiting for the lost piece, stops a press
 *    on the document before it reaches the button.
 */
export const RELOAD_KEY = "selestial.booking.reloaded";
export const RELOAD_AFTER = 60_000;

export const RELOAD_SCRIPT = `(function () {
  var again = function () {
    try {
      if (Date.now() - Number(sessionStorage.getItem("${RELOAD_KEY}") || 0) < ${RELOAD_AFTER}) return;
      sessionStorage.setItem("${RELOAD_KEY}", String(Date.now()));
    } catch (e) { return; }
    location.reload();
  };
  addEventListener("click", function (event) {
    if (event.target && event.target.closest && event.target.closest("[data-bk-reload]")) location.reload();
  }, true);
  addEventListener("error", function (event) {
    var lost = event.target;
    if (!lost || lost.tagName !== "SCRIPT" || String(lost.src).indexOf("/_next/") < 0 || document.documentElement.dataset.bkReady) return;
    if (navigator.onLine) setTimeout(again, 500);
    else addEventListener("online", again, { once: true });
  }, true);
})();`;
