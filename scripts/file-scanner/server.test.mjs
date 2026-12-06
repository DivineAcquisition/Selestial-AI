/**
 * The malware check service (scripts/file-scanner/server.mjs) against a stand-in clamd that speaks clamd's own
 * TCP protocol, and Selestial's client (convex/lib/recruiter/fileScan.ts) against that service's answers.
 */
import { request } from "node:http";
import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { scannerServer, verdictOf } from "./server.mjs";
import { parseVerdict, scanWithService } from "../../convex/lib/recruiter/fileScan";

const TOKEN = "t".repeat(40);
const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";
const closers = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
  delete process.env.FILE_SCAN_URL;
  delete process.env.FILE_SCAN_TOKEN;
});

/** A clamd that reads INSTREAM chunks exactly as clamd does and finds the EICAR test string. */
function fakeClamd() {
  const received = [];
  const server = createServer((socket) => {
    let buffer = Buffer.alloc(0);
    let command = null;
    const body = [];
    socket.on("data", (data) => {
      buffer = Buffer.concat([buffer, data]);
      if (command === null) {
        const end = buffer.indexOf(0);
        if (end < 0) return;
        command = buffer.subarray(1, end).toString();
        buffer = buffer.subarray(end + 1);
        if (command === "PING") return socket.end("PONG\0");
        if (command === "VERSION") return socket.end("ClamAV 1.4.2/27512/Fri Dec  4 09:30:00 2026\0");
      }
      while (buffer.length >= 4) {
        const size = buffer.readUInt32BE(0);
        if (buffer.length < 4 + size) return;
        if (size === 0) {
          const file = Buffer.concat(body).toString("latin1");
          received.push(file.length);
          return socket.end(file.includes("EICAR-STANDARD-ANTIVIRUS-TEST-FILE") ? "stream: Eicar-Signature FOUND\0" : "stream: OK\0");
        }
        body.push(buffer.subarray(4, 4 + size));
        buffer = buffer.subarray(4 + size);
      }
    });
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => {
    closers.push(() => new Promise((done) => server.close(done)));
    resolve({ port: server.address().port, received });
  }));
}

async function scanner(clamdPort, maxBytes) {
  const server = scannerServer({ token: TOKEN, clamdHost: "127.0.0.1", clamdPort, maxBytes });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(() => new Promise((done) => server.close(done)));
  return server.address().port;
}

function post(port, body, token = TOKEN) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/scan", method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream" } }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(parts).toString() || "{}") }));
    });
    req.on("error", (error) => (error.code === "ECONNRESET" || error.code === "EPIPE" ? resolve({ status: 413, body: {} }) : reject(error)));
    req.end(body);
  });
}

describe("the malware check service", () => {
  it("streams the file to clamd and answers clean or infected", async () => {
    const clamd = await fakeClamd();
    const port = await scanner(clamd.port);
    const big = Buffer.alloc(200_000, 65);
    expect(await post(port, big)).toEqual({ status: 200, body: { clean: true, engine: "ClamAV 1.4.2/27512/Fri Dec  4 09:30:00 2026" } });
    // Sent in chunks, and all of it arrived.
    expect(clamd.received).toEqual([200_000]);
    expect(await post(port, Buffer.from(EICAR))).toEqual({ status: 200, body: { clean: false, threats: ["Eicar-Signature"] } });
  });

  it("refuses a wrong token and a file that is too large, and fails when clamd isn't there", async () => {
    const clamd = await fakeClamd();
    const port = await scanner(clamd.port, 1000);
    expect((await post(port, Buffer.from("x"), "w".repeat(40))).status).toBe(401);
    expect((await post(port, Buffer.alloc(5000))).status).toBe(413);
    expect(clamd.received).toEqual([]);
    const lonely = await scanner(1);
    expect(await post(lonely, Buffer.from("x"))).toEqual({ status: 502, body: { error: "clamd did not answer" } });
    expect(() => scannerServer({ token: "short" })).toThrow(/32 characters/);
  });

  it("reads clamd's replies strictly", () => {
    expect(verdictOf("stream: OK")).toEqual({ clean: true });
    expect(verdictOf("stream: Win.Test.EICAR_HDB-1 FOUND")).toEqual({ clean: false, threats: ["Win.Test.EICAR_HDB-1"] });
    expect(verdictOf("INSTREAM size limit exceeded. ERROR")).toBeNull();
  });
});

describe("Selestial's client for it", () => {
  const answer = (status, body) => async () => new Response(JSON.stringify(body), { status });

  it("sends the bytes with the token over HTTPS and reads only an explicit verdict", async () => {
    expect(await scanWithService(new Uint8Array([1]), answer(200, { clean: true }))).toEqual({ state: "not_configured" });
    process.env.FILE_SCAN_URL = "https://scanner.example.test/scan";
    process.env.FILE_SCAN_TOKEN = TOKEN;
    const sent = [];
    const out = await scanWithService(new Uint8Array([1, 2, 3]), async (url, init) => {
      sent.push({ url, auth: init.headers.Authorization, size: init.body.byteLength });
      return new Response(JSON.stringify({ clean: true, engine: "ClamAV 1.4.2" }), { status: 200 });
    });
    expect(out).toEqual({ state: "clean", engine: "ClamAV 1.4.2" });
    expect(sent).toEqual([{ url: "https://scanner.example.test/scan", auth: `Bearer ${TOKEN}`, size: 3 }]);
    expect(await scanWithService(new Uint8Array([1]), answer(200, { clean: false, threats: ["Eicar-Signature"] }))).toEqual({ state: "infected", threats: ["Eicar-Signature"] });
    expect(await scanWithService(new Uint8Array([1]), answer(401, {}))).toEqual({ state: "failed", why: "The malware check refused Selestial's token." });
    expect(await scanWithService(new Uint8Array([1]), answer(502, {}))).toEqual({ state: "failed", why: "The malware check answered 502." });
    expect(await scanWithService(new Uint8Array([1]), async () => Promise.reject(new Error("down")))).toEqual({ state: "failed", why: "The malware check didn't answer." });
    expect(parseVerdict({ result: "ok" })).toEqual({ state: "failed", why: "The malware check gave no verdict." });
    process.env.FILE_SCAN_URL = "http://scanner.example.test/scan";
    expect(await scanWithService(new Uint8Array([1]), answer(200, { clean: true }))).toEqual({ state: "failed", why: "The malware check must be reached over HTTPS." });
  });
});
