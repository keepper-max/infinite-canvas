import assert from "node:assert/strict";
import test from "node:test";
import { readConfig } from "../src/config.js";
import { ModelGateway, runningHubModelProfile, tiangangCatalogItems, type CompiledGenerationRequest } from "../src/model-gateway.js";
import { VolcengineArkProvider } from "../src/volcengine-ark-provider.js";
import { ProviderError } from "../src/provider.js";
import { tiangangAmount } from "../src/tiangang-pricing.js";
import { BillingService } from "../src/billing-service.js";
import { OperationsService } from "../src/operations-service.js";
import { TiangangProvider } from "../src/tiangang-provider.js";

const config = { baseUrl: "https://api-ml.tiangangaitp.com/api/v3", apiKey: "test-only", catalogUrl: "" };
const request: CompiledGenerationRequest = { modelId: "tiangang.video.doubao-seedance-2-5-260628", providerId: "tiangang", upstreamModel: "doubao-seedance-2-5-260628", capability: "video", mode: "multiref", prompt: "test", upstreamParameters: { duration: 5, resolution: "720p", ratio: "16:9", generate_audio: true } };

test("Tiangang configuration reads only server env and has the documented native base URL", () => {
  const env = { DATABASE_URL: "postgres://test.invalid/test", OBJECT_STORAGE_ENDPOINT: "http://storage.invalid", OBJECT_STORAGE_BUCKET: "test", OBJECT_STORAGE_ACCESS_KEY_ID: "test-only", OBJECT_STORAGE_SECRET_ACCESS_KEY: "test-only" };
  assert.equal(readConfig(env).tiangang?.apiKey, "");
  assert.equal(readConfig({ ...env, TIANGANG_API_KEY: " test-only " }).tiangang?.apiKey, "test-only");
  assert.equal(readConfig(env).tiangang?.baseUrl, config.baseUrl);
});

test("Tiangang catalog adds its own model without switching a channel or overwriting other providers", async () => {
  const models = tiangangCatalogItems(); assert.equal(models.length, 57);
  const profile = runningHubModelProfile(models[0]);
  assert.deepEqual(profile?.modes, ["t2v", "i2v", "flf2v", "multiref"]);
  assert.equal(profile?.limits.maxAudios, 0);
  assert.equal(profile?.parameterMap.omniReferenceTaskType, "omni_reference_task_type");
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  await new ModelGateway({ async query(sql: string, values?: unknown[]) { calls.push({ sql, values }); return { rows: [], rowCount: 1 }; } } as never).refreshTiangangCatalog();
  assert.equal(calls[0].values?.[0], "tiangang");
  const insert = calls.find(c => c.sql.includes("insert into model_catalog"));
  assert.equal(insert?.values?.[0], request.modelId);
  assert.ok(!calls.some(c => c.sql.includes("platform_settings")));
  assert.doesNotMatch(insert!.sql.split("on conflict(id)")[1], /enabled\s*=/);
});

test("Tiangang creates and queries the documented endpoint preserving references and metered usage", async (t) => {
  const urls: string[] = []; let body: Record<string, any> = {};
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    urls.push(String(url)); assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-only");
    if (init?.method === "POST") { body = JSON.parse(String(init.body)); return Response.json({ id: "task-1", status: "queued" }); }
    return Response.json({ id: "task-1", status: "succeeded", content: { video_url: "https://video.invalid/output.mp4" }, usage: { completion_tokens: 100000, total_tokens: 100000 } });
  });
  const client = new VolcengineArkProvider(config, 0, undefined, "tiangang_public_direct_2026-11-26", false);
  await client.create({ ...request, references: [{ role: "identity_reference", url: "https://images.invalid/a.png", mimeType: "image/png" }, { role: "video_input", url: "https://video.invalid/reference.mp4", mimeType: "video/mp4" }] });
  const result = await client.get("task-1");
  assert.deepEqual(urls, [config.baseUrl + "/contents/generations/tasks", config.baseUrl + "/contents/generations/tasks/task-1"]);
  assert.equal(body.content[1].role, "reference_image"); assert.equal(body.content[2].role, "reference_video");
  assert.equal(result.usage?.completion_tokens, 100000); assert.equal(result.usage?.billing_amount_source, "tiangang_public_direct_2026-11-26");
  assert.equal(result.artifacts?.length, 1);
});

test("Tiangang failed tasks never imply no charge and a missing result never becomes completed", async (t) => {
  const client = new VolcengineArkProvider(config, 0, undefined, "tiangang_public_direct_2026-11-26", false);
  t.mock.method(globalThis, "fetch", async () => Response.json({ status: "failed", error: { message: "generation failed" } }));
  await assert.rejects(client.get("task"), (e: unknown) => e instanceof ProviderError && (e.safeDetails.usage as any).billable === undefined);
  t.mock.method(globalThis, "fetch", async () => Response.json({ status: "succeeded", usage: { completion_tokens: 100000 } }));
  await assert.rejects(client.get("task"), (e: unknown) => e instanceof ProviderError && e.code === "PROVIDER_RESULT_MISSING");
});

test("Tiangang observed envelopes are unwrapped and logical errors never poll forever", async (t) => {
  const client = new TiangangProvider(config, 0);
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => Response.json({ code: 100000, msg: "SUCCESS", data: init?.method === "POST" ? { id: "native-task", status: "queued" } : { id: "native-task", status: "succeeded", content: { video_url: "https://video.invalid/output.mp4" }, usage: { completion_tokens: 100000 } } }));
  assert.equal((await client.create(request)).providerJobId, "native-task");
  assert.equal((await client.get("native-task")).status, "completed");
  t.mock.method(globalThis, "fetch", async () => Response.json({ code: 100100, msg: "任务不存在", data: null }));
  await assert.rejects(client.get("missing"), (e: unknown) => e instanceof ProviderError && e.message === "任务不存在" && e.safeDetails.providerCode === "100100");
});

test("Tiangang calculates verified 7.2-discount CNY rates once and rejects unknown receipts", () => {
  for (const [resolution, withoutVideo, withVideo] of [["480p", "5.04", "3.024"], ["720p", "5.04", "3.024"], ["1080p", "5.544", "3.312"]]) {
    const input = { upstreamModel: request.upstreamModel, capability: "video", usage: { completion_tokens: 100000 }, parameters: { resolution } };
    assert.equal(tiangangAmount(input), withoutVideo);
    assert.equal(tiangangAmount({ ...input, inputSnapshot: { references: [{ mimeType: "video/mp4" }] } }), withVideo);
    assert.equal(tiangangAmount({ ...input, inputSnapshot: { references: [{ mimeType: "image/png" }] } }), withoutVideo);
  }
  for (const value of [undefined, null, "", -1, 0, true, {}, [1000], 1.5]) assert.equal(tiangangAmount({ upstreamModel: request.upstreamModel, capability: "video", usage: { completion_tokens: value } }), null);
  assert.equal(tiangangAmount({ upstreamModel: "unknown", capability: "video", usage: { completion_tokens: 1000 } }), null);
  assert.equal(tiangangAmount({ upstreamModel: request.upstreamModel, capability: "video", usage: { completion_tokens: 1000 }, parameters: { resolution: "unknown" } }), null);
});

test("Tiangang settlement retains CNY and actual cost, or keeps the reservation for incomplete usage", async () => {
  for (const complete of [true, false]) {
    const calls: Array<{ sql: string; values?: unknown[] }> = []; let settlements = 0;
    const pool = { async query(sql: string, values?: unknown[]) { calls.push({ sql, values }); return { rows: sql.startsWith("select * from generation_jobs") ? [{ id: "job", provider: "tiangang", capability: "video", compiled_request: request, billing_meter_usage: complete ? { completion_tokens: 100000, total_tokens: 100000 } : {}, parameters: { resolution: "720p" }, input_snapshot: {} }] : [], rowCount: 1 }; } };
    const result = await new BillingService(pool as never, config, { async settleUsage() { settlements++; } } as never).finalizeProviderUsage("job");
    assert.equal(result.status, complete ? "settled" : "manual_review");
    assert.equal(settlements, complete ? 1 : 0);
    const insert = calls.find(c => c.sql.includes("insert into generation_usage"));
    if (complete) { assert.equal(insert?.values?.[15], "5.04"); assert.equal(insert?.values?.[16], "CNY"); assert.equal(JSON.parse(String(insert?.values?.[18])).billing_amount_source, "tiangang_public_direct_2026-11-26"); }
    else { assert.equal(insert, undefined); assert.ok(calls.some(c => c.values?.[1] === "天罡智算终态实际用量未核实，保留积分预留等待核账")); }
  }
});

test("Tiangang admin selection requires a configured server key and keeps admin checks", async () => {
  const calls: string[] = [];
  const pool = { async query(sql: string) { calls.push(sql); return { rows: sql.includes("from users") ? [{ is_admin: true }] : [], rowCount: 1 }; } };
  const service = new OperationsService(pool as never, { adminEmails: [] } as never, undefined, undefined, { tiangang: false });
  await assert.rejects(service.setManagedProvider("user", "tiangang", "request"), /天罡智算 API Key 尚未配置/);
  assert.ok(!calls.some(sql => sql.includes("insert into platform_settings")));
});
