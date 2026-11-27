/** Isolated acceptance: actual render of the saved revision, no model or ASR network calls. */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createDatabase } from "../src/db/client.js";
import { AutoCutService } from "../src/autocut/service.js";
import { AutoCutExecutor } from "../src/autocut/executor.js";
import { StorageQuotaService } from "../src/storage-quota-service.js";
import type { ObjectStorage } from "../src/object-storage.js";
const root = "H:/CodexStorage/autocut/poc";
const original = JSON.parse(
  await readFile(root + "/real-ai-report.json", "utf8"),
);
const { pool } = createDatabase("postgresql://p25@127.0.0.1:55485/autocut_qa");
const objects = new Map<string, Uint8Array>([
  ["speech-input", await readFile(root + "/speech-video.mp4")],
]);
const unsupported = async (): Promise<never> => {
  throw Error("Not supported by isolated render adapter");
};
const storage: ObjectStorage = {
  ensureReady: async () => {},
  createUploadUrl: unsupported,
  createDownloadUrl: unsupported,
  get: async (key) => {
    const b = objects.get(key);
    if (!b) throw Error("Unknown object");
    return b;
  },
  stat: unsupported,
  delete: async (key) => {
    objects.delete(key);
  },
  openDownload: async (key) => {
    const b = await storage.get(key);
    return {
      body: new ReadableStream({
        start(c) {
          c.enqueue(b);
          c.close();
        },
      }),
      status: 200,
      bytes: b.length,
      mimeType: "video/mp4",
    };
  },
  put: async (key, body, mimeType, sha256) => {
    objects.set(key, body);
    return { bytes: body.length, mimeType, sha256 };
  },
};
try {
  const service = new AutoCutService(
    pool,
    { add: async () => {}, remove: async () => false },
    true,
  );
  const detail = await service.get(original.projectId, original.task.actor_id);
  const task = await service.start(detail.project.id, original.task.actor_id, {
    operationId: randomUUID(),
    expectedRevision: detail.project.current_revision_id,
    kind: "render",
    prompt: "",
    mode: "speech",
    targetDurationMs: 30000,
    aspectRatio: "16:9",
    budgetCents: 0,
    confirmed: true,
  });
  let modelCalls = 0;
  const executor = new AutoCutExecutor(
    pool,
    service,
    storage,
    {
      complete: async () => {
        modelCalls++;
        throw Error("Model calls forbidden");
      },
    },
    "ffmpeg",
    "poc-v1",
    new StorageQuotaService(pool, 10 * 1024 ** 3, []),
  );
  await executor.execute(task.id);
  const final = await service.get(detail.project.id, original.task.actor_id);
  assert.equal(modelCalls, 0);
  assert.equal(final.tasks[0].status, "completed", final.tasks[0].error_code);
  const output = (
    await pool.query("select storage_key from asset_versions where id=$1", [
      final.tasks[0].output_asset_version_id,
    ])
  ).rows[0];
  await writeFile(
    root + "/rerender-output.mp4",
    await storage.get(output.storage_key),
  );
  await writeFile(
    root + "/rerender-report.json",
    JSON.stringify(
      { projectId: detail.project.id, task: final.tasks[0], modelCalls },
      null,
      2,
    ),
  );
  console.log("Actual saved-revision render completed; model calls: 0");
} finally {
  await pool.end();
}
