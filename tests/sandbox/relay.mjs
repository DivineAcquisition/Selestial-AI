// Between the private backend and the outside. Passes everything on, and on request loses answers: what was asked arrives, the reply doesn't.
import http from "node:http"; import net from "node:net";
const up = new URL(process.env.HTTPS_PROXY); let losing = 0, lost = 0;
const relay = http.createServer((q, r) => { const m = /^\/lose\/(\d+)$/.exec(q.url ?? ""); if (m) losing = Number(m[1]); r.end(JSON.stringify({ losing, lost })); });
relay.on("connect", (req, client, head) => {
  const out = net.connect(Number(up.port), up.hostname, () => { out.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n${up.username ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(up.username)}:${decodeURIComponent(up.password)}`).toString("base64")}\r\n` : ""}\r\n`); if (head.length) out.write(head); });
  let sent = 0, cut = false;
  client.on("data", (d) => {
    sent += d.length; out.write(d);
    // Past the handshake, this is a request. Its answer is held back, and the line drops once the other side has had time to act.
    if (losing > 0 && !cut && sent > 1800 && /api\.stripe\.com/.test(req.url)) { losing -= 1; lost += 1; cut = true; setTimeout(() => { client.destroy(); out.destroy(); }, 2500); }
  });
  out.on("data", (d) => { if (!cut) client.write(d); });
  for (const [a, b] of [[client, out], [out, client]]) { a.on("error", () => b.destroy()); a.on("close", () => b.destroy()); }
});
relay.listen(8899, "127.0.0.1");
