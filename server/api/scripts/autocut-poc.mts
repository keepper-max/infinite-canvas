/** Explicit development-only real API acceptance. Requires AUTOCUT_REAL_POC=1; hard test budget CNY1. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readConfig } from "../src/config.js";
import { createDatabase } from "../src/db/client.js";
import { applyMigrations } from "../src/db/migrate.js";
import { ModelGateway } from "../src/model-gateway.js";
import { Token360Provider } from "../src/provider.js";
import { CreditService } from "../src/credit-service.js";
import { BillingService } from "../src/billing-service.js";
import { JobService, JobExecutor } from "../src/job-service.js";
import { StorageQuotaService } from "../src/storage-quota-service.js";
import { AutoCutService } from "../src/autocut/service.js";
import { AutoCutExecutor } from "../src/autocut/executor.js";
import { ManagedAutoCutModel } from "../src/autocut/model.js";
import { configuredAsr } from "../src/autocut/asr.js";
import { probeMedia, runMedia } from "../src/autocut/media.js";
import type { ObjectStorage } from "../src/object-storage.js";

if (process.env.AUTOCUT_REAL_POC !== "1")
  throw new Error("Explicit paid PoC opt-in required");
const root = "H:/CodexStorage/autocut/poc";
await mkdir(root, { recursive: true });
// Credentials only enter this process memory; never written or printed.
const upstream = JSON.parse(
  execFileSync(
    "docker",
    [
      "exec",
      "canvas-part5-qa-worker-1",
      "node",
      "-e",
      "process.stdout.write(JSON.stringify({TOKEN360_API_KEY:process.env.TOKEN360_API_KEY,TOKEN360_UPSTREAM:process.env.TOKEN360_UPSTREAM,TOKEN360_CATALOG_URL:process.env.TOKEN360_CATALOG_URL}))",
    ],
    { encoding: "utf8" },
  ),
);
Object.assign(process.env, upstream, {
  DATABASE_URL: "postgresql://p25@127.0.0.1:55485/autocut_qa",
  AUTOCUT_ENABLED: "true",
  AUTOCUT_MODEL_ID: "catalog.text.qwen3.5-flash",
  AUTOCUT_MODEL_QUOTE_CENTS: "25",
  AUTOCUT_MODEL_MAX_OUTPUT_TOKENS: "4000",
  AUTOCUT_ANALYSIS_VERSION: "poc-v1",
  AUTOCUT_MODEL_VISION_VERIFIED: "true",
});
const config = readConfig({
  ...process.env,
  OBJECT_STORAGE_ENDPOINT: "http://unused.test",
  OBJECT_STORAGE_BUCKET: "unused",
  OBJECT_STORAGE_ACCESS_KEY_ID: randomUUID(),
  OBJECT_STORAGE_SECRET_ACCESS_KEY: randomUUID(),
});
const { pool } = createDatabase(config.databaseUrl);
await applyMigrations(pool);
// Real bytes on disk/in memory, same ObjectStorage contract as production S3. No network media URLs.
const objects = new Map<
  string,
  { body: Uint8Array; mimeType: string; sha256: string }
>();
const storage: ObjectStorage = {
  ensureReady: async () => {},
  createUploadUrl: async () => {
    throw new Error("not used");
  },
  createDownloadUrl: async () => {
    throw new Error("not used");
  },
  openDownload: async (key) => {
    const o = objects.get(key)!;
    return {
      body: new ReadableStream({
        start(c) {
          c.enqueue(o.body);
          c.close();
        },
      }),
      status: 200,
      bytes: o.body.length,
      mimeType: o.mimeType,
    };
  },
  stat: async (key) => {
    const o = objects.get(key);
    return o
      ? { bytes: o.body.length, mimeType: o.mimeType, sha256: o.sha256 }
      : null;
  },
  get: async (key) => objects.get(key)!.body,
  delete: async (key) => {
    objects.delete(key);
  },
  put: async (key, body, mimeType, sha256) => {
    objects.set(key, { body, mimeType, sha256 });
    return { bytes: body.length, mimeType, sha256 };
  },
};
const gateway = new ModelGateway(pool),
  credits = new CreditService(pool),
  quota = new StorageQuotaService(pool, config.assetStorageQuotaBytes);
const billing = new BillingService(pool, config.provider, credits);
const reconcileTimer = setInterval(
  () => void billing.runDue().catch(() => undefined),
  1000,
);
const background = new Set<Promise<unknown>>();
const jobExecutor = new JobExecutor(
  pool,
  gateway,
  new Token360Provider(config.provider, 0),
  storage,
  config.jobs,
  undefined,
  billing,
  undefined,
  quota,
  credits,
);
const jobs = new JobService(
  pool,
  {
    add: async (id) => {
      const p = new Promise((resolve) => setImmediate(resolve)).then(() =>
        jobExecutor.execute(id, 1),
      );
      background.add(p);
      void p.finally(() => background.delete(p));
    },
    remove: async () => false,
  },
  gateway,
  config.jobs,
  undefined,
  credits,
  billing,
  quota,
);
const service = new AutoCutService(
  pool,
  { add: async () => {}, remove: async () => true },
  true,
);
const asr = configuredAsr();
if (!asr) throw new Error("Local ASR paths must be explicitly configured");
const model = new ManagedAutoCutModel(pool, jobs, {
  modelId: process.env.AUTOCUT_MODEL_ID!,
  quoteCents: 25,
  maxOutputTokens: 4000,
  analysisVersion: "poc-v1",
});
const executor = new AutoCutExecutor(
  pool,
  service,
  storage,
  model,
  config.jobs.ffmpegPath,
  "poc-v1",
  quota,
  asr,
  root + "/tmp",
);
const report: Record<string, unknown> = {
  source: "locally synthesized authorized speech and FFmpeg graphics",
  productionChanged: false,
  modelBudgetCny: 1,
  transport:
    "existing provider and JobService; inline queue only for isolated development acceptance",
};
try {
  await gateway.refreshCatalog(config.provider.catalogUrl);
  if (process.env.AUTOCUT_VERIFY_VISION === "1") {
    const baseline = JSON.parse(
      await readFile(root + "/real-ai-report.json", "utf8"),
    );
    const spent = Number(
      (
        await pool.query(
          "select coalesce(sum(quote_cents),0)::int n from autocut_model_calls",
        )
      ).rows[0].n,
    );
    if (spent + 25 > 100)
      throw new Error(
        "Total development authorization exhausted; no new inference allowed",
      );
    const p = await service.owner(
      baseline.projectId,
      baseline.task.actor_id,
      true,
    );
    const task = await service.start(p.id, baseline.task.actor_id, {
      operationId: randomUUID(),
      expectedRevision: p.current_revision_id,
      kind: "edit",
      prompt: "独立视觉输入验收",
      mode: "custom",
      targetDurationMs: 1000,
      aspectRatio: "16:9",
      budgetCents: 25,
      confirmed: true,
    });
    await pool.query(
      "update autocut_tasks set status='running',stage='analysis' where id=$1",
      [task.id],
    );
    const frame = await readFile(root + "/vision.jpg");
    process.env.AUTOCUT_MODEL_DISABLE_THINKING = "true";
    const result = await model.complete(
      task.id,
      "vision-verification",
      '只根据图片识别画面。返回JSON {"visibleText":"图中实际英文文字","description":"主色、形状、是否真人"}。不可猜测或使用题目中的文字充当识别结果。',
      ["data:image/jpeg;base64," + frame.toString("base64")],
      AbortSignal.timeout(180000),
    );
    const ok = String((result as any).visibleText).includes("Q7K9");
    await pool.query(
      "update autocut_tasks set status=$2,stage='completed',progress=100,finished_at=now() where id=$1",
      [task.id, ok ? "completed" : "failed"],
    );
    await writeFile(
      root + "/vision-report.json",
      JSON.stringify(
        {
          passed: ok,
          result,
          calls: (await service.get(p.id, baseline.task.actor_id)).calls,
        },
        null,
        2,
      ),
    );
    assert.ok(ok, "Vision OCR challenge failed");
    console.log(
      "Actual image-only API challenge passed. Total model-call reservations stay within CNY1.",
    );
  } else {
    const prior =
      process.env.AUTOCUT_RESUME === "1"
        ? JSON.parse(await readFile(root + "/real-ai-report.json", "utf8"))
        : null;
    const existingBudget = Number(
      (
        await pool.query(
          "select coalesce(sum(quote_cents),0)::int n from autocut_model_calls",
        )
      ).rows[0].n,
    );
    if (!prior && existingBudget > 0)
      throw new Error(
        "A paid request exists. Use explicit resume of its task; never start over.",
      );
    const actor = prior?.task.actor_id || randomUUID(),
      workspace = prior
        ? (
            await pool.query(
              "select project_id from autocut_projects where id=$1",
              [prior.projectId],
            )
          ).rows[0].project_id
        : randomUUID();
    if (!prior) {
      await pool.query(
        "insert into users(id,email,is_admin) values($1,$2,true)",
        [actor, `autocut-real-${actor}@example.test`],
      );
      await pool.query(
        "insert into projects(id,owner_id,name) values($1,$2,'AutoCut real API acceptance')",
        [workspace, actor],
      );
      await pool.query(
        "insert into project_members(project_id,user_id,role) values($1,$2,'owner')",
        [workspace, actor],
      );
      await credits.grant(
        actor,
        actor,
        {
          credits: 100,
          source: "promotion",
          note: "Isolated QA points; no production balance",
          idempotencyKey: randomUUID(),
        },
        randomUUID(),
      );
    }
    // Use the current platform's configured exchange rate only; never invent a rate.
    const pricing = JSON.parse(
      execFileSync(
        "ssh",
        [
          "-F",
          "H:/CodexStorage/ssh/shoumiren-deploy-config",
          "shoumiren-production",
          "docker exec -i jingjie-studio-api-1 node --input-type=module",
        ],
        {
          input:
            "import pg from 'pg';const p=new pg.Pool({connectionString:process.env.DATABASE_URL});const r=await p.query(\"select value from platform_settings where key='credit_pricing'\");process.stdout.write(JSON.stringify(r.rows[0].value));await p.end();",
          encoding: "utf8",
          stdio: ["pipe", "pipe", "pipe"],
        },
      ),
    );
    await pool.query(
      "insert into platform_settings(key,value) values('credit_pricing',$1) on conflict(key) do update set value=excluded.value",
      [pricing],
    );
    const bytes = await readFile(root + "/speech-video.mp4"),
      sha = createHash("sha256").update(bytes).digest("hex");
    let project, task;
    if (!prior) {
      const a = (
        await pool.query(
          "insert into assets(project_id,kind,name,created_by) values($1,'video','授权自制口播测试.mp4',$2) returning id",
          [workspace, actor],
        )
      ).rows[0];
      const v = (
        await pool.query(
          "insert into asset_versions(asset_id,version,storage_key,mime_type,bytes,sha256,source,created_by) values($1,1,'speech-input','video/mp4',$2,$3,'upload',$4) returning id",
          [a.id, bytes.length, sha, actor],
        )
      ).rows[0];
      await storage.put("speech-input", bytes, "video/mp4", sha);
      project = await service.create(workspace, actor, {
        name: "真实语音剪辑验收",
        assetVersionIds: [v.id],
      });
      task = await service.start(project.id, actor, {
        operationId: randomUUID(),
        expectedRevision: null,
        kind: "edit",
        prompt:
          "去掉长停顿，保留完整意思，生成带字幕的精简视频。素材不足请如实说明。",
        mode: "speech",
        targetDurationMs: 30000,
        aspectRatio: "16:9",
        budgetCents: 100 - existingBudget,
        confirmed: true,
      });
    } else {
      await storage.put("speech-input", bytes, "video/mp4", sha);
      project = await service.owner(prior.projectId, actor, true);
      for (const call of prior.calls)
        if (call.generation_job_id)
          await billing.reconcileJob(call.generation_job_id, true);
      if (prior.task.input.plannerVersion !== 2) {
        const { plannerVersion, ...oldInput } = prior.task.input;
        task = await service.start(project.id, actor, {
          ...oldInput,
          operationId: randomUUID(),
          expectedRevision: project.current_revision_id,
          budgetCents: 100 - existingBudget,
        });
      } else task = await service.retry(project.id, prior.task.id, actor);
    }
    report.projectId = project.id;
    await executor.execute(task.id);
    const detail = await service.get(project.id, actor);
    report.task = detail.tasks[0];
    report.calls = detail.calls;
    report.timeline = detail.timeline;
    report.analyses = detail.analyses;
    if (detail.tasks[0].status !== "completed")
      throw new Error(`AUTOCUT_REAL_POC_STOPPED:${detail.tasks[0].error_code}`);
    const output = (
      await pool.query("select storage_key from asset_versions where id=$1", [
        detail.tasks[0].output_asset_version_id,
      ])
    ).rows[0];
    await writeFile(
      root + "/real-ai-output.mp4",
      await storage.get(output.storage_key),
    );
    report.output = root + "/real-ai-output.mp4";
    report.metadata = await probeMedia(
      config.jobs.ffmpegPath,
      root + "/real-ai-output.mp4",
      AbortSignal.timeout(30000),
    );
    assert.ok(detail.timeline.subtitles.length > 0);
    assert.ok(detail.calls.reduce((s, c) => s + c.quote_cents, 0) <= 100);
    console.log(
      "Real API AutoCut completed; budget reservations within CNY1. Report contains actual usage, no credentials.",
    );
  }
} catch (e) {
  report.failure = e instanceof Error ? e.message : "failed";
  console.error("PoC stopped:", report.failure);
  process.exitCode = 1;
} finally {
  clearInterval(reconcileTimer);
  await Promise.allSettled(background);
  if (process.env.AUTOCUT_VERIFY_VISION !== "1")
    await writeFile(
      root + "/real-ai-report.json",
      JSON.stringify(report, null, 2),
    );
  await pool.end();
}
