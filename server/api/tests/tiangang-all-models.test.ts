import assert from "node:assert/strict";
import test from "node:test";
import { tiangangCatalogItems, runningHubModelProfile, ModelGateway, type CompiledGenerationRequest } from "../src/model-gateway.js";
import { TIANGANG_MODELS } from "../src/tiangang-catalog.js";
import { tiangangAmount } from "../src/tiangang-pricing.js";
import { TiangangProvider } from "../src/tiangang-provider.js";
import { ProviderError } from "../src/provider.js";

const config = { baseUrl: "https://api-ml.tiangangaitp.com/api/v3", apiKey: "test-only", catalogUrl: "" };
function request(model: string, overrides: Partial<CompiledGenerationRequest> = {}): CompiledGenerationRequest {
  const d = TIANGANG_MODELS.find(x => x.model === model)!;
  return { modelId: "tiangang." + d.capability + "." + model, providerId: "tiangang", upstreamModel: model, capability: d.capability, mode: d.modes[0], prompt: "test", upstreamParameters: { duration: 5, resolution: "720p", ratio: "16:9" }, ...overrides };
}

test("all 57 documented/catalog models have distinct identities, supported profiles and explicit pricing availability", async () => {
  const items = tiangangCatalogItems();
  assert.equal(items.length, 57);
  assert.equal(new Set(items.map(x => x.endpoint)).size, 57);
  assert.equal(items.filter(x => x.default_enabled).length, 26);
  assert.equal(items.filter(x => x.output_type === "image").length, 5);
  for (const item of items) {
    const profile = runningHubModelProfile(item)!;
    assert(profile);
    assert(profile.modes.length);
    const limits = profile.limits;
    const ratio = (limits.parameterSchema as Array<{ key: string; options?: unknown[] }>).find(x => x.key === "aspectRatio");
    if (Array.isArray(limits.aspectRatios)) assert(ratio?.options?.every(x => (limits.aspectRatios as unknown[]).includes(x)));
    const parameters: Record<string, unknown> = profile.capability === "video" ? { duration: 5, resolution: (limits.resolutions as string[])[0], aspectRatio: "16:9" } : {};
    const mode = profile.modes[0];
    const references = mode === "i2i" || mode === "i2v" ? [{ role: mode === "i2v" ? "first_frame" : "image_reference", url: "https://example.com/reference.png", mimeType: "image/png" }] : [];
    const row = { id: String(item.endpoint), display_name: String(item.display_name), provider_id: "tiangang", capability: profile.capability, upstream_model: item.endpoint, catalog_metadata: {}, modes: profile.modes, accepted_parameters: profile.acceptedParameters, required_parameters_by_mode: profile.requiredParametersByMode, limits, parameter_map: profile.parameterMap };
    const g = new ModelGateway({ async query() { return { rows: [row], rowCount: 1 }; } } as never);
    const compiled = await g.compile({ modelId: row.id, capability: profile.capability, mode, prompt: "test", parameters, references });
    assert.equal(compiled.upstreamModel, item.endpoint);
    assert.equal(compiled.providerId, "tiangang");
  }
});

test("catalog refresh keeps unknown-price models disabled without changing an existing admin choice", async () => {
  const calls: Array<{ sql: string; values?: unknown[] }> = [];
  await new ModelGateway({ async query(sql: string, values?: unknown[]) { calls.push({ sql, values }); return { rows: [], rowCount: 1 }; } } as never).refreshTiangangCatalog();
  const rows = calls.filter(x => x.sql.includes("insert into model_catalog"));
  assert.equal(rows.filter(x => x.values?.[6] === true).length, 26);
  assert.equal(rows.filter(x => x.values?.[6] === false).length, 31);
  assert(rows.every(x => !/enabled\s*=/.test(x.sql.split("on conflict(id)")[1])));
  assert(!calls.some(x => x.sql.includes("platform_settings")));
});

test("Chat uses its documented host, preserves actual usage and handles text/image content", async t => {
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://api.tiangangaitp.com/v1/chat/completions");
    const b = JSON.parse(String(init?.body)); assert.equal(b.stream, false); assert.equal(b.max_tokens, 512);
    assert(Array.isArray(b.messages[0].content));
    return Response.json({ id: "chat-1", choices: [{ message: { content: "answer" } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } });
  });
  const result = await new TiangangProvider(config, 0).create(request("qwen4-max", { upstreamParameters: { max_tokens: 512 }, references: [{ role: "image_reference", url: "https://example.com/1.png", mimeType: "image/png" }] }));
  assert.equal(result.artifacts?.[0].text, "answer"); assert.equal(result.usage?.prompt_tokens, 1000);
});

test("Seedream JSON image editing preserves references, format and every returned layer", async t => {
  t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    assert.equal(String(url), "https://api-ml.tiangangaitp.com/v1/images/generations");
    const b = JSON.parse(String(init?.body)); assert.deepEqual(b.image, ["https://example.com/1.png", "https://example.com/2.png"]); assert.equal(b.output_format, "jpeg");
    return Response.json({ data: [{ url: "https://example.com/base.jpeg", output_format: "jpeg" }, { url: "https://example.com/layer.png", output_format: "png" }], usage: { generated_images: 2 } });
  });
  const result = await new TiangangProvider(config, 0).create(request("doubao-seedream-5-0-pro-260628", { mode: "i2i", upstreamParameters: { size: "2K", output_format: "jpeg" }, references: [1, 2].map(n => ({ role: "image_reference", mimeType: "image/png", url: `https://example.com/${n}.png` })) }));
  assert.equal(result.artifacts?.length, 2); assert.equal(result.artifacts?.[0].mimeType, "image/jpeg"); assert.equal(result.artifacts?.[1].mimeType, "image/png");
});

for (const [model, protocol, path, created, finished] of [
  ["Qwen-Image-Edit-2509", "async-image", "/v1/images/generations", { code: 100000, data: { taskId: "task.image", taskStatus: "PENDING" } }, { code: 100000, data: { taskId: "task.image", taskStatus: "SUCCEEDED", url: "https://example.com/image.webp" } }],
  ["Wan2.2-T2V-A14B", "async-video", "/v1/video/generations", { code: 100000, data: { taskId: "task.video", taskStatus: "PENDING" } }, { code: 100000, data: { taskStatus: "SUCCEEDED", url: "https://example.com/video.mp4" } }],
  ["MiniMax-H3", "minimax", "/v2/video_generation", { task_id: "h3-1" }, { task: { id: "h3-1", status: "succeeded", content: { url: "https://example.com/video.mp4" }, resolution: "768P", usage: { output_seconds: 5, input_seconds: 0, input_image_count: 0 } } }],
  ["wan3.0-video-prime", "wan3", "/api/v1/services/aigc/video-generation/video-synthesis", { output: { task_id: "wan-1", task_status: "PENDING" } }, { output: { task_id: "wan-1", task_status: "SUCCEEDED", video_url: "https://example.com/video.mp4" }, usage: { duration: 5 } }],
] as const) {
  test(`${model} keeps its protocol and poll identity across Worker restarts`, async t => {
    let calls = 0;
    t.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
      calls++;
      if (calls === 1) {
        assert.equal(String(url), "https://api-ml.tiangangaitp.com" + path);
        const b = JSON.parse(String(init?.body));
        if (protocol === "async-image") { assert.equal(b.image, "https://example.com/1.png"); assert.equal(b.image2, "https://example.com/2.png"); assert(!b.references); }
        if (protocol === "async-video") assert.equal(b.parameters.size, "1280*720");
        if (protocol === "minimax") { assert.equal(b.resolution, "768P"); assert(!("generate_audio" in b)); }
        if (protocol === "wan3") { assert.equal(b.input.prompt, "test"); assert.equal(b.parameters.audio, true); }
        return Response.json(created);
      }
      assert.equal(init?.method, "GET");
      assert(String(url).includes(protocol === "minimax" ? "/v2/query/video_generation/" : protocol === "wan3" ? "/api/v1/tasks/" : "/v1/tasks/"));
      return Response.json(finished);
    });
    const createdResult = await new TiangangProvider(config, 0).create(request(model, protocol === "async-image" ? { mode: "i2i", upstreamParameters: { size: "1280*720" }, references: [1, 2].map(n => ({ role: "image_reference", mimeType: "image/png", url: `https://example.com/${n}.png` })) } : protocol === "minimax" ? { upstreamParameters: { duration: 5, resolution: "768p", ratio: "16:9" } } : {}));
    assert(createdResult.providerJobId?.startsWith("tg:" + protocol + ":"));
    const result = await new TiangangProvider(config, 0).get(createdResult.providerJobId!);
    assert.equal(result.status, "completed"); assert.equal(result.artifacts?.length, 1);
  });
}

test("new async failures and unknown states never imply free billing or endless polling", async t => {
  const client = new TiangangProvider(config, 0);
  for (const status of ["FAILED", "UNKNOWN", "CANCELED", "unexpected", "SUCCEEDED"]) {
    t.mock.method(globalThis, "fetch", async () => Response.json({ code: 100000, data: { taskStatus: status } }));
    await assert.rejects(client.get("tg:async-image:id"), e => e instanceof ProviderError && e.safeDetails.usage !== undefined && (e.safeDetails.usage as Record<string, unknown>).billable !== false);
    t.mock.restoreAll();
  }
});

test("new prices use the exact model, video-input tier, context and supplier usage", () => {
  const amount = (model: string, usage: Record<string, unknown>, parameters = {}) => tiangangAmount({ upstreamModel: model, capability: model === "MiniMax-H3" || model.startsWith("doubao-seedance") ? "video" : "text", usage, parameters });
  assert.equal(amount("doubao-seedance-2-5-flash-261115", { completion_tokens: 100000 }, { resolution: "720p" }), "3.312");
  assert.equal(amount("doubao-seedance-2-0-260128", { completion_tokens: 100000 }, { resolution: "1080p" }), "3.672");
  assert.equal(amount("MiniMax-H3", { output_seconds: 5, input_seconds: 2, input_image_count: 1 }, { resolution: "768p" }), "2.775");
  assert.equal(amount("MiniMax-H3", { output_seconds: 5 }, { resolution: "768p" }), null);
  assert.equal(amount("glm-5.3", { prompt_tokens: 1000, completion_tokens: 1000 }), "0.0216");
  assert.equal(amount("qwen3.7-plus", { prompt_tokens: 300000, completion_tokens: 1000 }), "1.2768");
  assert.equal(amount("qwen4-max", { prompt_tokens: 1000, completion_tokens: 1000, prompt_tokens_details: { cached_tokens: 500 } }), "0.02115");
  assert.equal(amount("deepseek-v4.1-flash-1017", { prompt_tokens: 1000, completion_tokens: 1000, provider_completed_at: "2026-11-26T02:00:00Z" }), "0.0035");
  assert.equal(amount("deepseek-v4.1-flash-1017", { prompt_tokens: 1000, completion_tokens: 1000, provider_completed_at: "2026-11-26T05:00:00Z" }), "0.00175");
  assert.equal(amount("deepseek-v4.1-flash-1017", { prompt_tokens: 1000, completion_tokens: 1000 }), null);
  assert.equal(amount("glm-5.3", { prompt_tokens: 1000, completion_tokens: 1000, cache_creation_input_tokens: 100 }), null);
  assert.equal(amount("GLM-4.6", { prompt_tokens: 1000, completion_tokens: 1000 }), null);
});
