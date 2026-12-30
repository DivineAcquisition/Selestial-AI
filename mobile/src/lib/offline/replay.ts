/**
 * Sends queued ops, oldest first, when the phone is online and the person is in the right company and role. Before
 * each op the visit is read again through My Work, so an op is only replayed while the person still has the visit.
 * An op is "Received" only once the server's mutation has returned.
 */
import type { ConvexReactClient } from "convex/react";

import { api, type Id } from "../convex";
import { log } from "../telemetry";
import { current, fileFor, tidy, update } from "./queue";
import { backoff, classify, UPLOAD_REUSE_MS, type Op } from "./rules";

let running = false;
const nextTry = new Map<string, number>();

export type ReplayScope = { owner: string; company: string };

export async function replay(client: ConvexReactClient, scope: ReplayScope, onLostAccess: (company: string) => void): Promise<void> {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    const due = current().filter((op) => op.owner === scope.owner && op.company === scope.company && (op.state === "waiting" || op.state === "sending") && (nextTry.get(op.id) ?? 0) <= now);
    const checked = new Map<string, boolean>();
    for (const op of due) {
      const companyId = op.company as Id<"companies">;
      const assignmentId = op.assignment as Id<"assignments">;
      try {
        if (!checked.has(op.assignment)) {
          await client.query(api.myWork.visit, { companyId, assignmentId });
          checked.set(op.assignment, true);
        }
        await update(op.id, { state: "sending" });
        await send(client, op, companyId, assignmentId);
        nextTry.delete(op.id);
        await update(op.id, { state: "received", lastError: null });
      } catch (error) {
        const { outcome, message } = classify(error);
        if (outcome === "retry") {
          nextTry.set(op.id, Date.now() + backoff(op.attempts));
          await update(op.id, { state: "waiting", attempts: op.attempts + 1, lastError: message });
          // Offline: stop this pass; the next connectivity change starts another.
          break;
        }
        if (outcome === "lost_access") {
          await update(op.id, { state: "failed", lastError: message });
          onLostAccess(op.company);
          break;
        }
        await update(op.id, { state: outcome === "conflict" ? "conflict" : "failed", attempts: op.attempts + 1, lastError: message });
      }
    }
    await tidy();
  } catch (error) {
    log.warn("replay", error);
  } finally {
    running = false;
  }
}

async function send(client: ConvexReactClient, op: Op, companyId: Id<"companies">, assignmentId: Id<"assignments">) {
  const payload = op.payload;
  if (payload.kind === "checklist") {
    await client.mutation(api.myWork.setChecklistItemVisit, { companyId, assignmentId, itemId: payload.itemId as Id<"checklistItems">, state: payload.state, skipReason: payload.skipReason, expected: payload.expected });
    return;
  }
  let storageId = payload.storageId;
  if (!storageId || !payload.uploadedAt || Date.now() - payload.uploadedAt > UPLOAD_REUSE_MS) {
    const file = fileFor(payload.file);
    if (!file) throw { data: { code: "invalid", message: "The photo is no longer on this phone. Take it again." } };
    const url = await client.mutation(api.myWork.photoUploadUrlVisit, { companyId, assignmentId, kind: payload.photoKind });
    const result = await file.upload(url, { httpMethod: "POST", headers: { "Content-Type": payload.mime } });
    if (result.status < 200 || result.status >= 300) throw new Error(`upload network status ${result.status}`);
    storageId = (JSON.parse(result.body) as { storageId: string }).storageId;
    await update(op.id, { payload: { ...payload, storageId, uploadedAt: Date.now() } });
  }
  await client.mutation(api.myWork.attachPhotoVisit, { companyId, assignmentId, storageId: storageId as Id<"_storage">, kind: payload.photoKind, clientKey: op.id, itemId: payload.itemId as Id<"checklistItems"> | undefined, areaKey: payload.areaKey });
}
