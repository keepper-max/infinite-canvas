import assert from "node:assert/strict";
import test from "node:test";
import type { ObjectStorage } from "../src/object-storage.js";
import type { CompiledGenerationRequest } from "../src/model-gateway.js";
import { inlineWangsuImages, losslessWangsuImage, WANGSU_VIDEO_MAX_REQUEST_BYTES } from "../src/wangsu-inline-references.js";
import sharp from "sharp";
import { WangsuProvider } from "../src/wangsu-provider.js";
import { ProviderError, providerUserMessage } from "../src/provider.js";

const request: CompiledGenerationRequest = {
  modelId: "wangsu.video.test", upstreamModel: "doubao-seedance-2-5-260628", providerId: "wangsu",
  capability: "video", mode: "multiref", prompt: "test", upstreamParameters: { duration: 5, ratio: "16:9" },
  references: [
    { role: "first_frame", storageKey: "projects/private/a", mimeType: "image/png", url: "https://old.invalid/a" },
    { role: "last_frame", storageKey: "projects/private/a", mimeType: "image/png" },
    { role: "reference_audio", storageKey: "projects/private/audio", url: "https://old.invalid/audio", mimeType: "audio/wav" },
  ],
};
const config = { baseUrl: "https://gateway.invalid/doubao", apiKey: "test-only", catalogUrl: "" };
function fixture() {
  const reads: string[] = [];
  const storage = {
    async openDownload(key: string) { reads.push(key); return { body: new Blob(["PNG-content"]).stream(), mimeType: "image/png", bytes: 11 }; },
    async createDownloadUrl(key: string) { assert.equal(key, "projects/private/audio"); return "https://old.invalid/audio"; },
  } as unknown as ObjectStorage;
  return { storage, reads, client: new WangsuProvider(config, 0, storage) };
}

test("platform images become exact data URLs without changing originals or non-image references", async () => {
  const { storage, reads } = fixture();
  const result = await inlineWangsuImages(request, storage);
  assert.deepEqual(reads, ["projects/private/a"]);
  assert.equal(result.references?.[0].url, "data:image/png;base64,UE5HLWNvbnRlbnQ=");
  assert.equal(result.references?.[0].url, result.references?.[1].url);
  assert.equal(result.references?.[0].storageKey, undefined);
  assert.equal(result.references?.[1].role, "last_frame");
  assert.equal(result.references?.[2], request.references?.[2]);
  assert.equal(request.references?.[0].storageKey, "projects/private/a");
});

test("native Wangsu payload preserves frames and never re-signs inline images", async (t) => {
  const { client, reads } = fixture();
  let body: Record<string, any> = {};
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    body = JSON.parse(String(init?.body)); return Response.json({ id: "upstream-task", status: "queued" });
  });
  const prepared = await client.prepare({ ...request, mode: "flf2v" });
  await client.create(prepared);
  assert.deepEqual(reads, ["projects/private/a"]);
  assert.equal(body.content.length, 3);
  assert.equal(body.content[1].role, "first_frame");
  assert.equal(body.content[2].role, "last_frame");
  assert.match(body.content[1].image_url.url, /^data:image\/png;base64,/);
  assert.equal(body.ratio, "adaptive");
  assert.equal(body.references, undefined);
});

test("text-only and unused frame references do not read image bytes", async () => {
  const { storage, reads } = fixture();
  await inlineWangsuImages({ ...request, mode: "t2v" }, storage);
  await inlineWangsuImages({ ...request, mode: "i2v", references: [request.references![1]] }, storage);
  assert.equal(reads.length, 0);
});

test("read failure, incomplete content, wrong MIME and cancellation never submit a paid request", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({}); });
  for (const download of [null, { mimeType: "text/plain", bytes: 11 }, { mimeType: "image/png", bytes: 12 }]) {
    const storage = { async openDownload() {
      if (!download) throw new Error("private signed URL with credentials");
      return { ...download, body: new Blob(["PNG-content"]).stream() };
    } } as unknown as ObjectStorage;
    await assert.rejects(new WangsuProvider(config, 0, storage).create(request),
      (error: unknown) => error instanceof ProviderError && error.code === "PROVIDER_UPLOAD_FAILED" && !error.message.includes("credentials"));
  }
  const { client } = fixture(); const controller = new AbortController(); controller.abort();
  await assert.rejects(client.create(request, controller.signal));
  assert.equal(calls, 0);
});

test("the actual UTF-8 request body including prompt is bounded before provider dispatch", async (t) => {
  const { client } = fixture(); let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({}); });
  await assert.rejects(client.create({ ...request, references: [], prompt: "字".repeat(Math.ceil(WANGSU_VIDEO_MAX_REQUEST_BYTES / 3)) }),
    (error: unknown) => error instanceof ProviderError && error.code === "INVALID_MODEL_PARAMETER" && !error.retryable);
  assert.equal(calls, 0);
});

test("PNG optimization is adopted only when smaller with identical decoded pixels and alpha", async () => {
  const png = await sharp({ create: { width: 128, height: 128, channels: 4, background: { r: 80, g: 120, b: 180, alpha: 0.5 } } }).png({ compressionLevel: 0 }).toBuffer();
  const result = await losslessWangsuImage(png, "image/png");
  assert.equal(result.mimeType, "image/webp");
  assert.ok(result.bytes.byteLength < png.byteLength);
  assert.deepEqual(await sharp(result.bytes).ensureAlpha().raw().toBuffer(), await sharp(png).ensureAlpha().raw().toBuffer());
  const jpeg = await sharp(png).jpeg().toBuffer();
  assert.equal((await losslessWangsuImage(jpeg, "image/jpeg")).bytes, jpeg);
});

test("original PNG above the gateway limit can succeed after lossless compression", async () => {
  const png = await sharp({ create: { width: 3000, height: 3000, channels: 4, background: { r: 20, g: 60, b: 120, alpha: 1 } } }).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(png.byteLength > WANGSU_VIDEO_MAX_REQUEST_BYTES);
  const storage = { async openDownload() { return { bytes: png.byteLength, mimeType: "image/png", body: new Blob([png]).stream() }; } } as unknown as ObjectStorage;
  const result = await inlineWangsuImages({ ...request, references: [request.references![0]] }, storage);
  assert.match(result.references![0].url!, /^data:image\/webp;base64,/);
  assert.ok(Buffer.byteLength(result.references![0].url!) < WANGSU_VIDEO_MAX_REQUEST_BYTES);
  assert.equal(request.references![0].mimeType, "image/png");
});

test("localized errors redact any inline image data echoed by a provider", () => {
  assert.equal(providerUserMessage("图片校验失败 data:image/png;base64,cHJpdmF0ZQ==", "生成失败"), "图片校验失败 [IMAGE DATA]");
});

test("gateway body errors explain the real size problem rather than a generic parameter rejection", () => {
  assert.equal(providerUserMessage("read request body failed:http: request body too large", "生成失败"), "模型请求体过大，请减少参考素材后重试");
});
