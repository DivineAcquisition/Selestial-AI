/**
 * Selestial's malware check for applicant files (convex/lib/recruiter/fileScan.ts), run by the operator next to
 * a ClamAV daemon (clamd). It takes a file's bytes, streams them to clamd and answers with a verdict. It keeps
 * nothing: no file, no name, no log of contents. See scripts/file-scanner/README.md to run it.
 *
 *   POST /scan     Authorization: Bearer <SCAN_TOKEN>, body = the file's bytes
 *                  200 {"clean": true, "engine": "ClamAV 1.4.2/27512/..."} or {"clean": false, "threats": ["Eicar-Signature"]}
 *                  401 wrong token · 413 too large · 502 clamd failed (Selestial then doesn't read the file)
 *   GET  /healthz  200 when clamd answers PING
 *
 * Environment: SCAN_TOKEN (required, 32+ characters), CLAMD_HOST (127.0.0.1), CLAMD_PORT (3310), PORT (8080),
 * MAX_BYTES (12 MiB: Selestial sends at most 10 MB).
 */
import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { connect } from "node:net";
import { pathToFileURL } from "node:url";

const CHUNK = 64 * 1024;

/** One clamd command over TCP. INSTREAM sends the bytes in length-prefixed chunks, then a zero-length chunk. */
export function clamd(command, { host, port, bytes, timeoutMs = 60_000 }) {
  return new Promise((resolve, reject) => {
    const socket = connect({ host, port });
    const parts = [];
    const timer = setTimeout(() => socket.destroy(new Error("clamd timed out")), timeoutMs);
    socket.on("connect", () => {
      socket.write(`z${command}\0`);
      if (bytes) {
        for (let at = 0; at < bytes.length; at += CHUNK) {
          const chunk = bytes.subarray(at, at + CHUNK);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.length, 0);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      }
    });
    socket.on("data", (data) => parts.push(data));
    socket.on("end", () => {
      clearTimeout(timer);
      resolve(Buffer.concat(parts).toString("utf8").replace(/\0+$/, "").trim());
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}

/** clamd's answer to INSTREAM: "stream: OK", "stream: <name> FOUND", or an error ("... ERROR"). */
export function verdictOf(reply) {
  if (/^stream: OK$/.test(reply)) return { clean: true };
  const found = /^stream: (.+) FOUND$/.exec(reply);
  if (found) return { clean: false, threats: [found[1]] };
  return null;
}

function sameToken(given, expected) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function scannerServer({ token, clamdHost = "127.0.0.1", clamdPort = 3310, maxBytes = 12 * 1024 * 1024 }) {
  if (!token || token.length < 32) throw new Error("SCAN_TOKEN must be set, at least 32 characters.");
  const target = { host: clamdHost, port: clamdPort };
  const send = (res, status, body) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(body));
  };
  return createServer((req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      clamd("PING", target)
        .then((reply) => send(res, reply === "PONG" ? 200 : 502, { ok: reply === "PONG" }))
        .catch(() => send(res, 502, { ok: false }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/scan") return send(res, 404, { error: "not found" });
    const auth = req.headers.authorization ?? "";
    if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), token)) {
      req.resume();
      return send(res, 401, { error: "unauthorized" });
    }
    const parts = [];
    let size = 0;
    let refused = false;
    req.on("data", (data) => {
      if (refused) return;
      size += data.length;
      if (size > maxBytes) {
        refused = true;
        send(res, 413, { error: "too large" });
        req.destroy();
        return;
      }
      parts.push(data);
    });
    req.on("end", async () => {
      if (refused) return;
      try {
        const bytes = Buffer.concat(parts);
        const verdict = verdictOf(await clamd("INSTREAM", { ...target, bytes }));
        if (!verdict) return send(res, 502, { error: "clamd could not scan this file" });
        const engine = await clamd("VERSION", target).catch(() => "ClamAV");
        send(res, 200, verdict.clean ? { clean: true, engine } : { clean: false, threats: verdict.threats });
      } catch {
        send(res, 502, { error: "clamd did not answer" });
      }
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const server = scannerServer({ token: process.env.SCAN_TOKEN ?? "", clamdHost: process.env.CLAMD_HOST, clamdPort: Number(process.env.CLAMD_PORT ?? 3310), maxBytes: Number(process.env.MAX_BYTES ?? 12 * 1024 * 1024) });
  const port = Number(process.env.PORT ?? 8080);
  server.listen(port, () => console.log(`file scanner listening on ${port}`));
}
