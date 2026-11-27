import assert from "node:assert/strict";
import test from "node:test";

import {
  downloadBytes,
  generationJobAttempts,
  JobExecutor,
  JobService,
} from "../src/job-service.js";
import { createJobSchema } from "../src/job-contract.js";
import { ProviderError } from "../src/provider.js";
import { DomainError } from "../src/domain.js";
import type { GenerationInput } from "../src/model-gateway.js";
import {
  isStalledQueueJobError,
  recoverInterruptedProviderJobs,
} from "../src/job-recovery.js";

test("generation jobs do not retry automatically", () => {
  assert.equal(generationJobAttempts(), 1);
});

test("reference preparation failure occurs before dispatch and leaves the reservation releasable", async () => {
  const sqls: string[] = [];
  const row = { id: "staging-job", project_id: "project", node_key: "node", status: "pending",
    provider: "wangsu", provider_submission_state: "not_started", input_snapshot: { references: [] } };
  const pool = { async query(sql: string) {
    sqls.push(sql);
    if (sql.includes("select * from generation_jobs")) return { rows: [row], rowCount: 1 };
    if (sql.includes("select status from generation_jobs")) return { rows: [{ status: "submitting" }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  } };
  let called = false;
  const executor = new JobExecutor(pool as never, { async compile() { return {}; } } as never,
    { async prepare() { throw new ProviderError("PROVIDER_UPLOAD_FAILED", "暂存失败", true); },
      async create() { called = true; } } as never, {} as never, { videoPollIntervalMs: 1000 } as never);
  await assert.rejects(executor.execute(row.id, 1), (error: unknown) => error instanceof ProviderError);
  assert.equal(called, false);
  assert.ok(!sqls.some((sql) => sql.includes("provider_submission_state=")));
  assert.equal(row.provider_submission_state, "not_started");
});

test("only BullMQ stalled failures trigger result recovery", () => {
  assert.equal(
    isStalledQueueJobError(
      new Error("job stalled more than allowable limit"),
    ),
    true,
  );
  assert.equal(isStalledQueueJobError(new Error("provider rejected")), false);
});

test("artifact download reconnects after sixty seconds without ending the job", async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async (_input, init) => {
    requests += 1;
    if (requests > 1) return new Response(new Uint8Array([1, 2, 3]));
    return new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener(
            "abort",
            () => controller.error(init.signal?.reason),
            { once: true },
          );
        },
      }),
    );
  };
  try {
    const result = await downloadBytes(
      "https://example.invalid/video.mp4",
      undefined,
      10,
      0,
    );
    assert.deepEqual([...result], [1, 2, 3]);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("artifact download refreshes an expired provider URL before reconnecting", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  globalThis.fetch = async (input, init) => {
    requestedUrls.push(String(input));
    if (requestedUrls.length > 1)
      return new Response(new Uint8Array([4, 5, 6]));
    return new Response(
      new ReadableStream({
        start(controller) {
          init?.signal?.addEventListener(
            "abort",
            () => controller.error(init.signal?.reason),
            { once: true },
          );
        },
      }),
    );
  };
  try {
    const result = await downloadBytes(
      "https://media.example/expired.mp4",
      undefined,
      10,
      0,
      async () => "https://media.example/refreshed.mp4",
    );
    assert.deepEqual([...result], [4, 5, 6]);
    assert.deepEqual(requestedUrls, [
      "https://media.example/expired.mp4",
      "https://media.example/refreshed.mp4",
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("artifact download resumes with Range and switches route after sustained low speed", async () => {
  const originalFetch = globalThis.fetch;
  const directRanges: string[] = [];
  const alternateRanges: string[] = [];
  globalThis.fetch = async (_input, init) => {
    directRanges.push(String(new Headers(init?.headers).get("range")));
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2]));
          init?.signal?.addEventListener(
            "abort",
            () => controller.error(init.signal?.reason),
            { once: true },
          );
        },
      }),
      { status: 206, headers: { "content-range": "bytes 0-3/4" } },
    );
  };
  try {
    const result = await downloadBytes(
      "https://media.example/video.mp4",
      undefined,
      1_000,
      0,
      undefined,
      async (range) => {
        alternateRanges.push(range);
        return new Response(new Uint8Array([3, 4]), {
          status: 206,
          headers: { "content-range": "bytes 2-3/4" },
        });
      },
      undefined,
      10,
      1_024,
      4,
    );
    assert.deepEqual([...result], [1, 2, 3, 4]);
    assert.deepEqual(directRanges, ["bytes=0-3"]);
    assert.deepEqual(alternateRanges, ["bytes=2-3"]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("job ID and billing trace use distinct SQL parameters", async () => {
  let insertSql = "";
  let insertValues: unknown[] = [];
  const jobRow = {
    id: "",
    project_id: "project-1",
    node_key: null,
    model_id: "gpt-5.5",
    capability: "text",
    mode: "chat",
    status: "pending",
    progress: 0,
    max_attempts: 1,
  };
  const client = {
    async query(sql: string, values?: unknown[]) {
      if (sql.includes("from project_members"))
        return { rows: [{ role: "owner" }], rowCount: 1 };
      if (sql.startsWith("select * from generation_jobs"))
        return { rows: [], rowCount: 0 };
      if (sql.startsWith("insert into generation_jobs")) {
        insertSql = sql;
        insertValues = values || [];
        jobRow.id = String(insertValues[0]);
        return { rows: [jobRow], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };
  const pool = {
    async query(sql: string) {
      if (sql.includes("from project_members"))
        return { rows: [{ role: "owner" }], rowCount: 1 };
      if (sql.startsWith("select * from generation_jobs"))
        return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      return client;
    },
  };
  const service = new JobService(
    pool as never,
    { async add() {}, async remove() { return true; } },
    {
      async compile(input: GenerationInput) {
        return {
          ...input,
          providerId: "token360",
          upstreamModel: "gpt-5.5",
          upstreamParameters: {},
        };
      },
    } as never,
    {} as never,
  );

  await service.create("project-1", "user-1", {
    modelId: "gpt-5.5",
    capability: "text",
    mode: "chat",
    prompt: "test",
    parameters: {},
    nodeRevision: 0,
    idempotencyKey: "billing-trace-parameter-test",
  });

  assert.match(insertSql, /now\(\),\$17,\$18,\$19,'pending'/);
  assert.equal(insertValues.length, 19);
  assert.deepEqual(insertValues[17], {});
  assert.equal(insertValues[18], insertValues[0]);
});

test("director jobs use the administrator selected text model", async () => {
  let compiledModel = "";
  let insertedModel = "";
  const jobRow = {
    id: "",
    project_id: "project-1",
    node_key: null,
    model_id: "text.director",
    capability: "text",
    mode: "chat",
    status: "pending",
    progress: 0,
    max_attempts: 1,
  };
  const query = async (sql: string, values?: unknown[]) => {
    if (sql.includes("director_settings"))
      return {
        rows: [
          {
            enabled: "true",
            model_id: "text.director",
            display_name: "导演模型",
          },
        ],
        rowCount: 1,
      };
    if (sql.includes("from project_members"))
      return { rows: [{ role: "owner" }], rowCount: 1 };
    if (sql.startsWith("select * from generation_jobs"))
      return { rows: [], rowCount: 0 };
    if (sql.startsWith("insert into generation_jobs")) {
      jobRow.id = String(values?.[0]);
      insertedModel = String(values?.[5]);
      return { rows: [jobRow], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };
  const client = { query, release() {} };
  const service = new JobService(
    {
      query,
      async connect() {
        return client;
      },
    } as never,
    {
      async add() {},
      async remove() {
        return true;
      },
    },
    {
      async compile(input: GenerationInput) {
        compiledModel = input.modelId;
        return {
          ...input,
          providerId: "token360",
          upstreamModel: input.modelId,
          upstreamParameters: {},
        };
      },
    } as never,
    {} as never,
  );

  await service.create("project-1", "user-1", {
    modelId: "text.user-default",
    capability: "text",
    mode: "chat",
    prompt: "规划漫剧",
    parameters: {},
    nodeRevision: 0,
    trace: { workflowKind: "director.workflow" },
    idempotencyKey: "director-model-override",
  });

  assert.equal(compiledModel, "text.director");
  assert.equal(insertedModel, "text.director");
});

test("disabled director rejects new planning jobs", async () => {
  const service = new JobService(
    {
      async query(sql: string) {
        assert.match(sql, /director_settings/);
        return {
          rows: [{ enabled: "false", model_id: null, display_name: null }],
          rowCount: 1,
        };
      },
    } as never,
    {
      async add() {},
      async remove() {
        return true;
      },
    },
    {} as never,
    {} as never,
  );

  await assert.rejects(
    () =>
      service.create("project-1", "user-1", {
        modelId: "text.user-default",
        capability: "text",
        mode: "chat",
        prompt: "规划漫剧",
        parameters: {},
        nodeRevision: 0,
        trace: { workflowKind: "director.workflow" },
        idempotencyKey: "director-disabled-job",
      }),
    (error: any) => error?.code === "DIRECTOR_DISABLED",
  );
});

test("recent director planning can be recovered for its creator", async () => {
  let queryValues: unknown[] | undefined;
  const service = new JobService(
    {
      async query(sql: string, values?: unknown[]) {
        assert.match(sql, /input_snapshot->'trace'->>'workflowKind'='director\.workflow'/);
        assert.match(sql, /created_by=\$1/);
        assert.match(sql, /status not in \('failed','cancelled','payment_required'\)/);
        assert.match(sql, /created_at>=now\(\)-interval '24 hours'/);
        queryValues = values;
        return {
          rows: [{ id: "director-job-1", status: "completed", idea: "雨夜重逢", profile: "short" }],
          rowCount: 1,
        };
      },
    } as never,
    {
      async add() {},
      async remove() {
        return true;
      },
    },
    {} as never,
    {} as never,
  );

  assert.deepEqual(await service.pendingDirectorJob("user-1"), {
    id: "director-job-1",
    status: "completed",
    idea: "雨夜重逢",
    profile: "short",
  });
  assert.deepEqual(queryValues, ["user-1"]);
});

test("director history lists only the creator's durable planning jobs", async () => {
  let queryValues: unknown[] | undefined;
  const now = new Date("2026-10-04T12:00:00.000Z");
  const service = new JobService(
    {
      async query(sql: string, values?: unknown[]) {
        assert.match(sql, /j\.created_by=\$1/);
        assert.match(sql, /workflowKind'='director\.workflow'/);
        assert.match(sql, /p\.deleted_at is null/);
        assert.match(sql, /limit 200/);
        queryValues = values;
        return {
          rows: [
            {
              id: "director-job-1",
              status: "failed",
              idea: "雨夜重逢",
              profile: "short",
              retryable: true,
              user_error_code: "PROVIDER_ERROR",
              user_error_message: "生成服务暂时不可用",
              output_asset_version_ids: [],
              created_at: now,
              updated_at: now,
            },
          ],
          rowCount: 1,
        };
      },
    } as never,
    { async add() {}, async remove() { return true; } },
    {} as never,
    {} as never,
  );

  assert.deepEqual(await service.directorHistory("user-1"), [
    {
      id: "director-job-1",
      status: "failed",
      idea: "雨夜重逢",
      profile: "short",
      retryable: true,
      error: { code: "PROVIDER_ERROR", message: "生成服务暂时不可用", retryable: true },
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    },
  ]);
  assert.deepEqual(queryValues, ["user-1"]);
});

test("Token360 virtual portrait references keep their provider asset IDs", async () => {
  const pool = {
    async query(sql: string, values?: unknown[]) {
      assert.match(sql, /virtual_portraits/);
      assert.deepEqual(values, [
        "11111111-1111-4111-8111-111111111111",
        "project-1",
      ]);
      return {
        rows: [
          {
            provider_asset_id: "ta_portrait_1",
            storage_key: "portrait/source.png",
            mime_type: "image/png",
          },
        ],
      };
    },
  };
  const executor = new JobExecutor(pool as never, {} as never, {} as never, {} as never, {} as never);
  const resolver = executor as unknown as {
    resolveAssetReferences(
      input: GenerationInput,
      projectId: string,
      providerId: string,
    ): Promise<GenerationInput>;
  };
  const resolved = await resolver.resolveAssetReferences(
    {
      modelId: "video.seedance-2-0",
      capability: "video",
      mode: "i2v",
      prompt: "test",
      references: [{ role: "first_frame", virtualPortraitId: "11111111-1111-4111-8111-111111111111" }],
    },
    "project-1",
    "token360",
  );
  assert.equal(resolved.references?.[0]?.url, "asset://ta_portrait_1");
});

test("RunningHub virtual portrait references use their source images", async () => {
  const pool = {
    async query(sql: string, values?: unknown[]) {
      assert.match(sql, /source_asset_version_id/);
      assert.deepEqual(values, [
        "11111111-1111-4111-8111-111111111111",
        "project-1",
      ]);
      return {
        rows: [
          {
            provider_asset_id: "ta_portrait_1",
            storage_key: "portrait/source.webp",
            mime_type: "image/webp",
          },
        ],
      };
    },
  };
  const storage = {
    async createDownloadUrl(storageKey: string) {
      assert.equal(storageKey, "portrait/source.webp");
      return "https://assets.example/portrait/source.webp";
    },
  };
  const executor = new JobExecutor(
    pool as never,
    {} as never,
    {} as never,
    storage as never,
    {} as never,
  );
  const resolver = executor as unknown as {
    resolveAssetReferences(
      input: GenerationInput,
      projectId: string,
      providerId: string,
    ): Promise<GenerationInput>;
  };
  const resolved = await resolver.resolveAssetReferences(
    {
      modelId: "runninghub.video.seedance-2-5",
      capability: "video",
      mode: "multiref",
      prompt: "test",
      references: [
        {
          role: "identity_reference",
          virtualPortraitId: "11111111-1111-4111-8111-111111111111",
        },
      ],
    },
    "project-1",
    "runninghub",
  );
  assert.equal(
    resolved.references?.[0]?.url,
    "https://assets.example/portrait/source.webp",
  );
  assert.equal(
    resolved.references?.[0]?.storageKey,
    "portrait/source.webp",
  );
  assert.equal(resolved.references?.[0]?.mimeType, "image/webp");
});

test("stored asset references retain an internal storage key", async () => {
  const pool = {
    async query() {
      return {
        rows: [
          {
            storage_key: "projects/project-1/assets/reference.png",
            mime_type: "image/png",
          },
        ],
      };
    },
  };
  const storage = {
    async createDownloadUrl() {
      return "https://assets.example/reference.png";
    },
    async stat() {
      return { bytes: 16, mimeType: "image/png" };
    },
  };
  const executor = new JobExecutor(
    pool as never,
    {} as never,
    {} as never,
    storage as never,
    {} as never,
  );
  const resolver = executor as unknown as {
    resolveAssetReferences(
      input: GenerationInput,
      projectId: string,
      providerId: string,
    ): Promise<GenerationInput>;
  };
  const resolved = await resolver.resolveAssetReferences(
    {
      modelId: "video.seedance-2-5",
      capability: "video",
      mode: "multiref",
      prompt: "test",
      references: [
        {
          role: "identity_reference",
          assetVersionId: "11111111-1111-4111-8111-111111111111",
        },
      ],
    },
    "project-1",
    "token360",
  );
  assert.equal(
    resolved.references?.[0]?.storageKey,
    "projects/project-1/assets/reference.png",
  );
  assert.equal(
    resolved.references?.[0]?.url,
    "https://assets.example/reference.png",
  );
});

test("managed job input accepts project portrait IDs but rejects direct asset URLs", () => {
  const input = {
    modelId: "video.seedance-2-0",
    capability: "video",
    mode: "i2v",
    prompt: "test",
    parameters: {},
    nodeRevision: 0,
    idempotencyKey: "portrait-test-key",
  } as const;
  assert.equal(
    createJobSchema.safeParse({ ...input, references: [{ role: "first_frame", virtualPortraitId: "11111111-1111-4111-8111-111111111111" }] }).success,
    true,
  );
  assert.equal(
    createJobSchema.safeParse({ ...input, references: [{ role: "first_frame", url: "asset://ta_forged" }] }).success,
    false,
  );
});

test("interrupted provider jobs resume existing results without a new submission", async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  const pool = {
    async query(sql: string, values?: unknown[]) {
      calls.push({ sql, values });
      if (sql.includes("from generation_jobs"))
        return {
          rows: [
            {
              id: "job-1",
              project_id: "project-1",
              node_key: "node-1",
              progress: 98,
            },
          ],
          rowCount: 1,
        };
      if (sql.includes("from job_artifacts"))
        return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    },
  };
  let removed = false;
  const queued: Array<{ name: string; data: { jobId: string } }> = [];
  const recovered = await recoverInterruptedProviderJobs(
    pool as never,
    {
      async getJob() {
        return {
          async getState() {
            return "failed";
          },
          async remove() {
            removed = true;
          },
        };
      },
      async add(name, data) {
        queued.push({ name, data });
      },
    },
    1,
  );

  assert.deepEqual(recovered, ["job-1"]);
  assert.equal(removed, true);
  assert.deepEqual(queued, [
    { name: "generation", data: { jobId: "job-1" } },
  ]);
  assert.equal(
    calls.some(({ sql }) => sql.includes("status='retrying'")),
    true,
  );
});

test("active provider jobs are not queued twice during recovery", async () => {
  const pool = {
    async query(sql: string) {
      if (sql.includes("from generation_jobs"))
        return {
          rows: [
            {
              id: "job-2",
              project_id: "project-1",
              node_key: "node-2",
              progress: 50,
            },
          ],
          rowCount: 1,
        };
      return { rows: [], rowCount: 0 };
    },
  };
  let added = false;
  const recovered = await recoverInterruptedProviderJobs(
    pool as never,
    {
      async getJob() {
        return {
          async getState() {
            return "active";
          },
          async remove() {
            throw new Error("must not remove an active job");
          },
        };
      },
      async add() {
        added = true;
      },
    },
    1,
  );

  assert.deepEqual(recovered, []);
  assert.equal(added, false);
});

test("interrupted downloads recover in the transfer queue without resubmitting generation", async () => {
  const calls: string[] = [];
  const pool = {
    async query(sql: string) {
      calls.push(sql);
      if (sql.includes("from generation_jobs"))
        return {
          rows: [
            {
              id: "job-transfer-1",
              project_id: "project-1",
              node_key: "node-transfer-1",
              status: "downloading",
              progress: 97,
            },
          ],
          rowCount: 1,
        };
      if (sql.includes("from job_artifacts")) return { rows: [], rowCount: 0 };
      return { rows: [], rowCount: 1 };
    },
  };
  let generationQueued = false;
  const transferJobs: Array<{ name: string; data: { jobId: string } }> = [];
  const recovered = await recoverInterruptedProviderJobs(
    pool as never,
    {
      async getJob() {
        return undefined;
      },
      async add() {
        generationQueued = true;
      },
    },
    1,
    {
      async getJob() {
        return undefined;
      },
      async add(name, data) {
        transferJobs.push({ name, data });
      },
    },
  );

  assert.deepEqual(recovered, ["job-transfer-1"]);
  assert.equal(generationQueued, false);
  assert.deepEqual(transferJobs, [
    { name: "transfer", data: { jobId: "job-transfer-1" } },
  ]);
  assert.equal(
    calls.some((sql) => sql.includes("status='downloading'")),
    true,
  );
});

test("resuming a provider job does not depend on the current model catalog", async () => {
  const row = {
    id: "job-3",
    project_id: "project-1",
    node_key: "node-3",
    provider_job_id: "video-existing",
    status: "retrying",
    progress: 98,
    input_snapshot: {},
  };
  const pool = {
    async query(sql: string) {
      if (sql.includes("select * from generation_jobs"))
        return { rows: [row], rowCount: 1 };
      if (sql.includes("select status from generation_jobs"))
        return { rows: [{ status: "running" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  let compiled = false;
  let resumed = false;
  const executor = new JobExecutor(
    pool as never,
    {
      async compile() {
        compiled = true;
        throw new Error("model catalog must not be consulted");
      },
    } as never,
    {
      async get(providerJobId: string) {
        resumed = providerJobId === "video-existing";
        return {
          providerJobId,
          status: "completed",
          progress: 100,
          artifacts: [],
        };
      },
    } as never,
    {} as never,
    { videoPollIntervalMs: 1 } as never,
  );

  await executor.execute("job-3", 1);

  assert.equal(compiled, false);
  assert.equal(resumed, true);
});


test("new canvas jobs enforce the active managed channel before reserving or queueing", async () => {
  let queued = false;
  let connected = false;
  const pool = { async query(sql: string) {
    return sql.includes("project_members") ? { rows: [{ role: "owner" }], rowCount: 1 } : { rows: [], rowCount: 0 };
  }, async connect() { connected = true; throw new Error("must reject before transaction/reservation"); } };
  const service = new JobService(pool as never, { async add() { queued = true; }, async remove() { return true; } }, {
    async compile(_input: GenerationInput, executor: unknown, managedOnly: boolean) {
      assert.equal(executor, pool);
      assert.equal(managedOnly, true);
      throw new DomainError("MODEL_NOT_AVAILABLE", "请刷新页面后重新选择模型", 422);
    },
  } as never, {} as never);
  await assert.rejects(service.create("project", "user", {
    modelId: "wangsu.video.doubao-seedance-2-5-260628", capability: "video", mode: "t2v", prompt: "test",
    parameters: {}, nodeRevision: 0, idempotencyKey: "stale-channel",
  }), (error: unknown) => error instanceof DomainError && error.code === "MODEL_NOT_AVAILABLE");
  assert.equal(queued, false);
  assert.equal(connected, false);
});


test("artifact download clamps the final Range to known size for OSS endpoints", async t => {
  const controller = new AbortController();
  const ranges: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("range")!; ranges.push(range);
    if (range === "bytes=0-3") return new Response(new Uint8Array([1, 2, 3, 4]), { status: 206, headers: { "content-range": "bytes 0-3/6", "content-length": "4" } });
    if (range === "bytes=4-5") return new Response(new Uint8Array([5, 6]), { status: 206, headers: { "content-range": "bytes 4-5/6", "content-length": "2" } });
    // The observed OSS behavior: an end beyond EOF returns the whole object as 200.
    // Abort this regression fixture so broken code cannot enter an infinite retry.
    controller.abort(new Error("requested Range exceeds known EOF"));
    return new Response(new Uint8Array([1, 2, 3, 4, 5, 6]), { status: 200, headers: { "content-length": "6" } });
  });
  const bytes = await downloadBytes("https://media.example/video.mp4", controller.signal, 60_000, 1_000, undefined, undefined, undefined, 30_000, 64 * 1024, 4);
  assert.deepEqual([...bytes], [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ranges, ["bytes=0-3", "bytes=4-5"]);
});
