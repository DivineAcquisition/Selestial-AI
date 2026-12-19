/**
 * The offline queue's storage: one SQLite table in the app's private database and photo copies in the app's private
 * document folder (never the shared photo library). Each op has a stable id that doubles as the server's clientKey,
 * so a retry is recorded once. Scoped to the signed-in person, company and visit; purged on sign-out, on a company or
 * role switch, and when access is lost.
 */
import * as Crypto from "expo-crypto";
import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";

import { admit, merged, RECEIVED_KEEP_MS, type Op, type OpPayload, type OpState } from "./rules";

const DB = "selestial-queue.db";
let db: SQLite.SQLiteDatabase | null = null;
const listeners = new Set<() => void>();
let snapshot: readonly Op[] = [];

function folder(): Directory {
  const dir = new Directory(Paths.document, "selestial-queue");
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

async function open(): Promise<SQLite.SQLiteDatabase> {
  if (db) return db;
  db = await SQLite.openDatabaseAsync(DB);
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ops (
      id TEXT PRIMARY KEY NOT NULL,
      owner TEXT NOT NULL,
      company TEXT NOT NULL,
      assignment TEXT NOT NULL,
      payload TEXT NOT NULL,
      state TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      lastError TEXT,
      createdAt INTEGER NOT NULL,
      updatedAt INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS ops_scope ON ops (owner, company, assignment);
  `);
  return db;
}

type Row = { id: string; owner: string; company: string; assignment: string; payload: string; state: string; attempts: number; lastError: string | null; createdAt: number; updatedAt: number };
const toOp = (row: Row): Op => ({ ...row, payload: JSON.parse(row.payload) as OpPayload, state: row.state as OpState });

async function refresh(): Promise<void> {
  const database = await open();
  snapshot = (await database.getAllAsync<Row>("SELECT * FROM ops ORDER BY createdAt ASC")).map(toOp);
  for (const listener of listeners) listener();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const current = (): readonly Op[] => snapshot;

export async function load(): Promise<void> {
  await refresh();
}

/** Queues a checklist tick or a photo. A photo is copied into app-private storage first; the original is untouched. */
export async function enqueue(scope: { owner: string; company: string; assignment: string }, payload: OpPayload): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
  const database = await open();
  await refresh();
  const mine = snapshot.filter((op) => op.owner === scope.owner);
  const verdict = admit(mine, { ...scope, payload });
  if (!verdict.ok) return verdict;
  const id = Crypto.randomUUID();
  let stored = payload;
  if (payload.kind === "photo") {
    const source = new File(payload.file);
    const copy = new File(folder(), `${id}.${payload.mime === "image/png" ? "png" : payload.mime === "image/heic" ? "heic" : "jpg"}`);
    await source.copy(copy); // async in SDK 58 (copySync is the blocking form)
    stored = { ...payload, file: copy.uri };
  }
  const previous = verdict.replaces ? snapshot.find((op) => op.id === verdict.replaces) : undefined;
  stored = merged(previous, stored);
  const now = Date.now();
  await database.withTransactionAsync(async () => {
    if (previous) await database.runAsync("DELETE FROM ops WHERE id = ?", previous.id);
    await database.runAsync("INSERT INTO ops (id, owner, company, assignment, payload, state, attempts, lastError, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, 'waiting', 0, NULL, ?, ?)", id, scope.owner, scope.company, scope.assignment, JSON.stringify(stored), now, now);
  });
  await refresh();
  return { ok: true, id };
}

export async function update(id: string, patch: { state?: OpState; attempts?: number; lastError?: string | null; payload?: OpPayload }): Promise<void> {
  const database = await open();
  const op = snapshot.find((row) => row.id === id);
  if (!op) return;
  const next = { ...op, ...patch };
  await database.runAsync("UPDATE ops SET state = ?, attempts = ?, lastError = ?, payload = ?, updatedAt = ? WHERE id = ?", next.state, next.attempts, next.lastError, JSON.stringify(next.payload), Date.now(), id);
  if (next.state === "received" && next.payload.kind === "photo") deleteFile(next.payload.file);
  await refresh();
}

/** Lets the person drop an op that needs attention (a conflict they've looked at, a refusal). */
export async function discard(id: string): Promise<void> {
  const database = await open();
  const op = snapshot.find((row) => row.id === id);
  if (op?.payload.kind === "photo") deleteFile(op.payload.file);
  await database.runAsync("DELETE FROM ops WHERE id = ?", id);
  await refresh();
}

/** Clears received ops after a while so the screen settles. */
export async function tidy(now = Date.now()): Promise<void> {
  const database = await open();
  await database.runAsync("DELETE FROM ops WHERE state = 'received' AND updatedAt < ?", now - RECEIVED_KEEP_MS);
  await refresh();
}

/**
 * Removes queued work and copied photos. With no scope, everything on the phone (sign-out). With an owner, that
 * person's; with a company too, only that company's (access lost there).
 */
export async function purge(scope?: { owner?: string; company?: string }): Promise<void> {
  const database = await open();
  await refresh();
  const doomed = snapshot.filter((op) => (!scope?.owner || op.owner === scope.owner) && (!scope?.company || op.company === scope.company));
  for (const op of doomed) if (op.payload.kind === "photo") deleteFile(op.payload.file);
  if (!scope?.owner && !scope?.company) {
    await database.runAsync("DELETE FROM ops");
    try {
      const dir = new Directory(Paths.document, "selestial-queue");
      if (dir.exists) dir.delete();
    } catch {
      // The folder may already be gone.
    }
  } else {
    for (const op of doomed) await database.runAsync("DELETE FROM ops WHERE id = ?", op.id);
  }
  await refresh();
}

function deleteFile(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already removed.
  }
}

/** The photo file to upload, if it is still on the phone. */
export function fileFor(uri: string): File | null {
  const file = new File(uri);
  return file.exists ? file : null;
}
