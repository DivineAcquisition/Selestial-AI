import { CHANNEL, PERSON_KEY } from "./config";

/**
 * The page Crisp runs in (/chat-frame), as plain HTML: no workspace code, no record, nothing in its address.
 *
 * Why a page of its own. Crisp's script reports the address and title of the page it runs in, and workspace titles can
 * hold a client's name. Here the only page it ever reports is this one. Its bubble also stays off the corner the agent
 * chat button uses.
 *
 * The workspace sends who the Owner is once this page says it is ready (src/components/app/live-chat). Messages are
 * accepted only from this site's own window that holds the frame.
 */
const SCRIPT = `(function () {
  var CHANNEL = ${JSON.stringify(CHANNEL)}, PERSON = ${JSON.stringify(PERSON_KEY)}, started = false;
  if (window.parent === window) return;
  function tell(type, extra) {
    window.parent.postMessage(Object.assign({ channel: CHANNEL, type: type }, extra || {}), location.origin);
  }
  function unread() {
    // After Crisp has counted the message it is telling us about.
    setTimeout(function () {
      try { tell("unread", { count: Number(window.$crisp.get("chat:unread:count")) || 0 }); } catch (e) {}
    }, 50);
  }
  function forget() {
    Object.keys(localStorage).forEach(function (name) { if (name.indexOf("crisp-client") === 0) localStorage.removeItem(name); });
    document.cookie.split(";").forEach(function (pair) {
      var name = pair.split("=")[0].trim();
      if (name.indexOf("crisp-client") !== 0) return;
      var expired = name + "=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
      document.cookie = expired;
      document.cookie = expired + "; domain=" + location.hostname;
    });
  }
  function start(who) {
    if (started) return;
    started = true;
    // Someone else's conversation, left by a session that ended without signing out, is never joined to this one.
    try {
      if (localStorage.getItem(PERSON) !== who.person) { forget(); localStorage.setItem(PERSON, who.person); }
    } catch (e) {}
    window.$crisp = [];
    window.CRISP_WEBSITE_ID = who.websiteId;
    window.CRISP_TOKEN_ID = who.key;
    if (location.hostname.indexOf(".") > 0) window.CRISP_COOKIE_DOMAIN = location.hostname;
    window.CRISP_RUNTIME_CONFIG = { lock_full_view: true };
    var crisp = window.$crisp;
    crisp.push(["config", "color:theme", ["deep_purple"]]);
    crisp.push(["config", "color:mode", [who.dark ? "dark" : "light"]]);
    crisp.push(["set", "user:email", [who.email]]);
    crisp.push(["set", "user:nickname", [who.name]]);
    crisp.push(["set", "user:company", [who.company]]);
    crisp.push(["set", "session:data", [[["selestial_company", who.person.split(":")[0]]]]]);
    crisp.push(["on", "session:loaded", function () { tell("loaded"); unread(); }]);
    crisp.push(["on", "message:received", unread]);
    crisp.push(["on", "chat:opened", unread]);
    crisp.push(["on", "chat:closed", function () { tell("closed"); }]);
    var script = document.createElement("script");
    script.src = "https://client.crisp.chat/l.js";
    script.async = true;
    script.onerror = function () { tell("failed"); };
    document.head.appendChild(script);
  }
  window.addEventListener("message", function (event) {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    var data = event.data;
    if (!data || data.channel !== CHANNEL) return;
    if (data.type === "start") start(data);
    else if (started && data.type === "open") window.$crisp.push(["do", "chat:open"]);
    else if (started && data.type === "close") window.$crisp.push(["do", "chat:close"]);
  });
  tell("ready");
})();`;

export const FRAME_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Chat with Selestial</title>
<style>html,body{height:100%;margin:0;background:transparent}</style>
</head>
<body>
<script>${SCRIPT}</script>
</body>
</html>`;
