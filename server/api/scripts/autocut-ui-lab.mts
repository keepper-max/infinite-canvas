/** Isolated browser acceptance only. Real DB and asset routes; queue is deliberately unconsumed (no paid calls). */
import { serve } from "@hono/node-server";
import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve, join as joinPath } from "node:path";
import { randomUUID, createHash } from "node:crypto";
import { createApp } from "../src/app.js";
import { createDatabase } from "../src/db/client.js";
import { applyMigrations } from "../src/db/migrate.js";
import { PostgresPlatformRepository } from "../src/repository.js";
import { PostgresAssetService } from "../src/asset-service.js";
import { hashSessionToken } from "../src/auth.js";
import { readConfig } from "../src/config.js";
import { AutoCutService } from "../src/autocut/service.js";
import { createAutoCutQueue } from "../src/autocut/queue.js";
import { StorageQuotaService } from "../src/storage-quota-service.js";
import { ModelGateway } from "../src/model-gateway.js";
import type { ObjectStorage } from "../src/object-storage.js";
const root = "H:/CodexStorage/autocut/poc";
const report = JSON.parse(
  await readFile(root + "/real-ai-report.json", "utf8"),
);
if (report.task?.status !== "completed")
  throw new Error("Real API PoC must pass first");
const { db, pool } = createDatabase(
  "postgresql://p25@127.0.0.1:55485/autocut_qa",
);
await applyMigrations(pool);
const repository = new PostgresPlatformRepository(db),
  actor = report.task.actor_id;
const p = (
  await pool.query("select * from autocut_projects where id=$1", [
    report.projectId,
  ])
).rows[0];
await pool.query(
  "insert into canvases(project_id) values($1) on conflict do nothing",
  [p.project_id],
);
const token = randomUUID(),
  tokenHash = hashSessionToken(token);
await repository.createSession(
  actor,
  tokenHash,
  new Date(Date.now() + 30 * 60000),
);
const uploadObjects = new Map<
  string,
  { body: Uint8Array; mimeType: string; sha256: string }
>();
const pending = new Set<string>();
const bytesFor = async (key: string) => {
  const uploaded = uploadObjects.get(key)?.body;
  if (uploaded) return uploaded;
  const rerender = await readFile(root + "/rerender-report.json", "utf8")
    .then(JSON.parse)
    .catch(() => null);
  return readFile(
    root +
      (key === "speech-input"
        ? "/speech-video.mp4"
        : rerender && key.includes(rerender.task.id)
          ? "/rerender-output.mp4"
          : "/real-ai-output.mp4"),
  );
};
const storage: ObjectStorage = {
  ensureReady: async () => {},
  createUploadUrl: async (key, mimeType, sha256) => {
    pending.add(key);
    return {
      url: `http://127.0.0.1:5312/__autocut/upload/${encodeURIComponent(key)}`,
      headers: { "content-type": mimeType, "x-amz-meta-sha256": sha256 },
    };
  },
  createDownloadUrl: async (key) => {
    const v = (
      await pool.query(
        "select id,storage_key from asset_versions where storage_key=$1 or thumbnail_storage_key=$1",
        [key],
      )
    ).rows[0];
    return (
      "/api/media/asset-versions/" +
      v.id +
      (v.storage_key === key ? "" : "?thumbnail=1")
    );
  },
  openDownload: async (key, range) => {
    const body = await bytesFor(key),
      match = /^bytes=(\d+)-(\d*)$/.exec(range || "");
    const start = match ? Number(match[1]) : 0,
      end = match?.[2]
        ? Math.min(body.length - 1, Number(match[2]))
        : body.length - 1;
    const sliced = body.slice(start, end + 1);
    return {
      body: new ReadableStream({
        start(c) {
          c.enqueue(sliced);
          c.close();
        },
      }),
      status: match ? 206 : 200,
      bytes: sliced.length,
      mimeType: uploadObjects.get(key)?.mimeType || "video/mp4",
      acceptRanges: "bytes",
      ...(match
        ? { contentRange: `bytes ${start}-${end}/${body.length}` }
        : {}),
    };
  },
  stat: async (key) => {
    const o = uploadObjects.get(key);
    if (o)
      return { bytes: o.body.length, mimeType: o.mimeType, sha256: o.sha256 };
    if (pending.has(key)) return null;
    const b = await bytesFor(key);
    return {
      bytes: b.length,
      mimeType: "video/mp4",
      sha256: createHash("sha256").update(b).digest("hex"),
    };
  },
  get: bytesFor,
  delete: async (key) => {
    uploadObjects.delete(key);
    pending.delete(key);
  },
  put: async (key, body, mimeType, sha256) => {
    uploadObjects.set(key, { body, mimeType, sha256 });
    return { bytes: body.length, mimeType, sha256 };
  },
};
const config = readConfig({
  DATABASE_URL: "postgresql://p25@127.0.0.1:55485/autocut_qa",
  OBJECT_STORAGE_ENDPOINT: "http://unused.test",
  OBJECT_STORAGE_BUCKET: "unused",
  OBJECT_STORAGE_ACCESS_KEY_ID: randomUUID(),
  OBJECT_STORAGE_SECRET_ACCESS_KEY: randomUUID(),
});
config.cookieName = "autocut_qa_session";
config.cookieSecure = false;
config.trustedOrigins = ["http://127.0.0.1:5312"];
const queue = createAutoCutQueue("redis://127.0.0.1:55486");
const service = new AutoCutService(pool, queue.port, true);
const assets = new PostgresAssetService(
  db,
  storage,
  pool,
  new StorageQuotaService(pool, config.assetStorageQuotaBytes),
);
for (const method of ["beginUpload", "completeUpload", "list"] as const) {
  const original = (assets[method] as any).bind(assets);
  (assets as any)[method] = async (...args: any[]) => {
    try {
      return await original(...args);
    } catch (e: any) {
      console.error(
        "Isolated asset failure",
        method,
        e.code || e.cause?.code,
        e.cause?.message || e.message,
      );
      throw e;
    }
  };
}
const app = createApp(
  repository,
  config,
  assets,
  undefined,
  new ModelGateway(pool),
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  undefined,
  service,
);
app.get("/__autocut/login", (c) => {
  c.header(
    "set-cookie",
    `${config.cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax`,
  );
  return c.redirect(`/autocut?edit=${p.id}&workspace=${p.project_id}`);
});
app.put("/__autocut/upload/:key", async (c) => {
  const key = c.req.param("key");
  if (!pending.has(key)) return c.notFound();
  const body = new Uint8Array(await c.req.arrayBuffer());
  uploadObjects.set(key, {
    body,
    mimeType: c.req.header("content-type") || "",
    sha256: createHash("sha256").update(body).digest("hex"),
  });
  return c.body(null, 200);
});
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 4312 });
const webRoot = resolve("../../web");
const { createServer } = createRequire(joinPath(webRoot, "package.json"))(
  "vite",
);
process.chdir(webRoot);
const vite = await createServer({
  root: webRoot,
  configFile: joinPath(webRoot, "vite.config.ts"),
  server: {
    host: "127.0.0.1",
    port: 5312,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:4312",
      "/__autocut": "http://127.0.0.1:4312",
    },
  },
});
await vite.listen();
console.log("AutoCut isolated UI ready on 5312; no paid task worker attached.");
async function close() {
  server.close();
  await vite.close();
  await repository.deleteSession(tokenHash);
  await queue.close();
  await pool.end();
}
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
