import assert from "node:assert/strict";
import test from "node:test";

import type { CompiledGenerationRequest } from "../src/model-gateway.js";
import {
  ProviderError,
  providerUserMessage,
  Token360Provider,
} from "../src/provider.js";

test("provider errors returned to users hide supplier branding", () => {
  assert.equal(
    providerUserMessage("RunningHub request rejected by 海马云", "生成失败"),
    "生成失败",
  );
  assert.equal(
    providerUserMessage("Token360 upstream failed", "生成失败"),
    "生成失败",
  );
});

test("provider errors translate common reference failures into Chinese", () => {
  assert.equal(
    providerUserMessage(
      "获取素材超时，请确认链接可访问后重试。 DoCall CreateAsset: RequestError: send request failed caused by: Post: context deadline exceeded (Client.Timeout exceeded while awaiting headers)",
      "视频生成失败",
    ),
    "参考素材下载超时，请重试",
  );
  assert.equal(
    providerUserMessage(
      "素材 content[8].image_url.url（重试已耗尽） 获取素材超时: InvalidParameter.DownloadFailed: tos: read body err:context deadline exceeded",
      "生成失败",
    ),
    "参考素材下载超时，请重试",
  );
  assert.equal(
    providerUserMessage("InvalidParameter: content[8].image_url.url invalid dimensions", "生成失败"),
    "参考素材参数不符合模型要求，请检查素材规格后重试",
  );
  assert.equal(
    providerUserMessage(
      "image data 5 failed: Image exceeds the maximum allowed total pixels",
      "生成失败",
    ),
    "参考图片像素超过模型上限，系统已支持自动缩小，请重新提交任务",
  );
  assert.equal(
    providerUserMessage(
      "The parameter `content[2]` is not valid: video pixel count must be greater than or equal to 407696",
      "生成失败",
    ),
    "参考视频像素低于模型最低要求，请提高视频分辨率后重试",
  );
  assert.equal(
    providerUserMessage(
      "The request was rejected because the input video may contain a real person.",
      "生成失败",
    ),
    "参考视频可能包含真人，模型已拒绝该请求，请改用已授权的虚拟人物或非真人素材",
  );
});

test("provider reports request timeout separately from connection failures", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const error = new Error("request timed out");
    error.name = "TimeoutError";
    throw error;
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await assert.rejects(
      provider.create({
        modelId: "text.gpt-5-5",
        upstreamModel: "gpt-5.5",
        providerId: "token360",
        capability: "text",
        mode: "chat",
        prompt: "test",
        parameters: {},
        references: [],
        upstreamParameters: {},
      }),
      (error: unknown) =>
        error instanceof ProviderError &&
        error.code === "PROVIDER_TIMEOUT" &&
        error.message === "模型响应超时，请稍后重试" &&
        error.retryable,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider leaves requests unbounded when submit timeout is disabled", async () => {
  const originalFetch = globalThis.fetch;
  let receivedSignal: AbortSignal | null | undefined;
  globalThis.fetch = async (_input, init) => {
    receivedSignal = init?.signal;
    return Response.json({ data: [{ b64_json: "AA==" }] });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    await provider.create({
      modelId: "image.test",
      upstreamModel: "image-test",
      providerId: "token360",
      capability: "image",
      mode: "t2i",
      prompt: "test",
      parameters: {},
      references: [],
      upstreamParameters: {},
    });
    assert.equal(receivedSignal, undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider keeps manual cancellation active when submit timeout is disabled", async () => {
  const originalFetch = globalThis.fetch;
  const controller = new AbortController();
  let receivedSignal: AbortSignal | null | undefined;
  globalThis.fetch = async (_input, init) => {
    receivedSignal = init?.signal;
    return Response.json({ data: [{ b64_json: "AA==" }] });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    await provider.create(
      {
        modelId: "image.test",
        upstreamModel: "image-test",
        providerId: "token360",
        capability: "image",
        mode: "t2i",
        prompt: "test",
        parameters: {},
        references: [],
        upstreamParameters: {},
      },
      controller.signal,
    );
    assert.equal(receivedSignal, controller.signal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider sends local job id as trace headers and preserves upstream trace", async () => {
  const originalFetch = globalThis.fetch;
  let headers: HeadersInit | undefined;
  globalThis.fetch = async (_input, init) => {
    headers = init?.headers;
    return Response.json(
      { data: [{ b64_json: "AA==" }], usage: { generated_images: 1 } },
      { headers: { "X-Trace-ID": "upstream-trace-1" } },
    );
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    const result = await provider.create(
      {
        modelId: "image.test",
        upstreamModel: "image-test",
        providerId: "token360",
        capability: "image",
        mode: "t2i",
        prompt: "test",
        parameters: {},
        references: [],
        upstreamParameters: {},
      },
      "local-job-1",
    );
    assert.equal(new Headers(headers).get("X-Trace-ID"), "local-job-1");
    assert.equal(new Headers(headers).get("X-Request-ID"), "local-job-1");
    assert.equal(result.billingTraceId, "upstream-trace-1");
    assert.deepEqual(result.usage, { generated_images: 1 });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("image output format is forwarded and retained in URL and base64 artifact types", async () => {
  const originalFetch = globalThis.fetch;
  let submitted: Record<string, unknown> = {};
  globalThis.fetch = async (_url, init) => {
    submitted = JSON.parse(String(init?.body));
    return Response.json({ data: [{ b64_json: "AA==" }, { url: "https://example.invalid/result" }] });
  };
  try {
    const provider = new Token360Provider({ baseUrl: "https://example.invalid", apiKey: "test-only", catalogUrl: "" }, 0);
    for (const [format, mime] of [["png", "image/png"], ["jpeg", "image/jpeg"], ["webp", "image/webp"], ["gif", "image/gif"], ["svg", "image/svg+xml"]]) {
      const result = await provider.create({ modelId: "image.test", upstreamModel: "image-test", providerId: "token360",
        capability: "image", mode: "t2i", prompt: "test", parameters: {}, upstreamParameters: { output_format: format } });
      assert.equal(submitted.output_format, format);
      assert.deepEqual(result.artifacts?.map((artifact) => artifact.mimeType), [mime, mime]);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider prefers the Token360 billing request header", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      {
        choices: [{ message: { content: "done" } }],
        usage: { total_tokens: 7 },
      },
      {
        headers: {
          "X-Oneapi-Request-Id": "token360-billing-request-1",
          "X-Trace-ID": "upstream-trace-1",
        },
      },
    );
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    const result = await provider.create(
      {
        capability: "text",
        upstreamModel: "gpt-test",
        prompt: "test",
        upstreamParameters: {},
      } as never,
      "local-job-id",
    );
    assert.equal(result.billingTraceId, "token360-billing-request-1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider falls back to the response id for billing reconciliation", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      {
        id: "chatcmpl-response-1",
        choices: [{ message: { content: "done" } }],
        usage: { total_tokens: 7 },
      },
      { headers: { "X-Trace-ID": "local-job-id", "X-Request-ID": "local-job-id" } },
    );
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    const result = await provider.create(
      {
        capability: "text",
        upstreamModel: "gpt-test",
        prompt: "test",
        upstreamParameters: {},
      } as never,
      "local-job-id",
    );
    assert.equal(result.billingTraceId, "chatcmpl-response-1");
    assert.deepEqual(result.usage, {
      total_tokens: 7,
      provider_request_id: "chatcmpl-response-1",
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("provider preserves the billing trace from a rejected initial response", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json(
      { error: { message: "invalid input" } },
      { status: 400, headers: { "x-trace-id": "provider-rejected-trace" } },
    );
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      0,
    );
    await assert.rejects(
      () =>
        provider.create(
          {
            capability: "text",
            upstreamModel: "gpt-test",
            prompt: "test",
            upstreamParameters: {},
          } as never,
          "local-job-id",
        ),
      (error: unknown) => {
        assert.ok(error instanceof ProviderError);
        assert.equal(
          error.safeDetails.billingTraceId,
          "provider-rejected-trace",
        );
        return true;
      },
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("video provider emits documented frame and multimodal reference shapes", async () => {
  const originalFetch = globalThis.fetch;
  const bodies: Array<Record<string, unknown>> = [];
  globalThis.fetch = async (_input, init) => {
    bodies.push(
      JSON.parse(String(init?.body || "{}")) as Record<string, unknown>,
    );
    return Response.json({ id: `job-${bodies.length}`, status: "queued" });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await provider.create(
      request("flf2v", {
        duration: 5,
        aspect_ratio: "16:9",
        firstFrame: { dataUrl: "data:image/png;base64,AA==" },
        lastFrame: { url: "https://example.invalid/last.png" },
      }),
    );
    await provider.create(
      request("multiref", {
        references: [
          {
            role: "identity_reference",
            dataUrl: "data:image/png;base64,AA==",
            mimeType: "image/png",
          },
          {
            role: "audio_reference",
            url: "https://example.invalid/ref.mp3",
            mimeType: "audio/mpeg",
          },
        ],
      }),
    );
    assert.deepEqual(bodies[0]?.frame_images, [
      {
        type: "image_url",
        frame_type: "first_frame",
        image_url: { url: "data:image/png;base64,AA==" },
      },
      {
        type: "image_url",
        frame_type: "last_frame",
        image_url: { url: "https://example.invalid/last.png" },
      },
    ]);
    assert.equal(bodies[0]?.aspect_ratio, "16:9");
    assert.equal(bodies[0]?.omni_reference_task_type, undefined);
    assert.deepEqual(bodies[1]?.input_references, [
      {
        type: "image_url",
        image_url: { url: "data:image/png;base64,AA==" },
        role: "reference",
      },
      {
        type: "audio_url",
        audio_url: { url: "https://example.invalid/ref.mp3" },
        role: "reference",
      },
    ]);
    assert.equal(bodies[1]?.omni_reference_task_type, undefined);
    await provider.create(
      request("multiref", {
        references: [],
        omni_reference_task_type: "reference",
      }),
    );
    assert.equal(bodies[2]?.omni_reference_task_type, "reference");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Token360 stages stored video references before submitting them", async () => {
  const originalFetch = globalThis.fetch;
  let submitted: Record<string, unknown> | undefined;
  const uploadedStorageKeys: string[] = [];
  globalThis.fetch = async (_input, init) => {
    submitted = JSON.parse(String(init?.body || "{}"));
    return Response.json({ id: "video-staged", status: "queued" });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
      {
        async uploadReference(reference) {
          uploadedStorageKeys.push(String(reference.storageKey));
          return "https://media.example/staged-reference.png";
        },
      },
    );
    await provider.create(
      request("multiref", {
        references: [
          {
            role: "identity_reference",
            url: "https://slow.example/reference.png",
            storageKey: "projects/project-1/reference.png",
            mimeType: "image/png",
          },
          {
            role: "identity_reference",
            url: "asset://ta_portrait_1",
            mimeType: "image/png",
          },
        ],
      }),
    );
    assert.deepEqual(uploadedStorageKeys, [
      "projects/project-1/reference.png",
    ]);
    assert.deepEqual(submitted?.input_references, [
      {
        type: "image_url",
        image_url: { url: "https://media.example/staged-reference.png" },
        role: "reference",
      },
      {
        type: "image_url",
        image_url: { url: "asset://ta_portrait_1" },
        role: "reference",
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Token360 stages stored image references before submitting them", async () => {
  const originalFetch = globalThis.fetch;
  let submitted: Record<string, unknown> | undefined;
  globalThis.fetch = async (_input, init) => {
    submitted = JSON.parse(String(init?.body || "{}"));
    return Response.json({ data: [{ b64_json: "AA==" }] });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
      {
        async uploadReference() {
          return "https://media.example/staged-image.png";
        },
      },
    );
    await provider.create({
      modelId: "image.reference-test",
      upstreamModel: "image-reference-test",
      providerId: "token360",
      capability: "image",
      mode: "i2i",
      prompt: "test",
      parameters: {},
      references: [],
      upstreamParameters: {
        images: [
          {
            role: "identity_reference",
            url: "https://slow.example/reference.png",
            storageKey: "projects/project-1/reference.png",
            mimeType: "image/png",
          },
        ],
      },
    });
    assert.deepEqual(submitted?.images, [
      {
        role: "identity_reference",
        url: "https://media.example/staged-image.png",
        mimeType: "image/png",
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("reference download timeouts are retryable and user friendly", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      id: "video-timeout",
      status: "failed",
      error: { message: "Timeout while downloading url=https://private.invalid" },
    });
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await assert.rejects(
      provider.get("video-timeout"),
      (error: unknown) =>
        error instanceof ProviderError &&
        error.code === "PROVIDER_REFERENCE_TIMEOUT" &&
        error.message === "参考素材下载超时，请重试" &&
        error.retryable,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("completed video without inline URL defers canonical content download", async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    return Response.json({ id: "video-1", status: "completed" });
  };
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    const result = await provider.get("video-1");
    assert.equal(result.artifacts?.[0]?.bytes, undefined);
    assert.equal(result.artifacts?.[0]?.url, undefined);
    assert.equal(urls.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("completed video ignores duplicate signed URLs for the same output", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      id: "video-duplicate",
      status: "completed",
      video_url: "https://media.example/video.mp4?signature=one",
      content: {
        url: "https://media.example/video.mp4?signature=two",
      },
    });
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    const result = await provider.get("video-duplicate");
    assert.equal(result.artifacts?.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("video provider explains generated-audio copyright rejection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      id: "video-1",
      status: "failed",
      error: {
        message:
          "The request was rejected because the generated audio may violate copyright restrictions.",
      },
    });
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await assert.rejects(
      provider.get("video-1"),
      (error: unknown) =>
        error instanceof ProviderError &&
        error.code === "PROVIDER_REJECTED" &&
        error.message === "生成音频可能涉及版权限制，请关闭生成音频后重试",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("video provider explains visual copyright rejection", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      id: "video-2",
      status: "failed",
      error: {
        message:
          "The request was rejected because the generated video may violate copyright restrictions.",
      },
    });
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await assert.rejects(
      provider.get("video-2"),
      (error: unknown) =>
        error instanceof ProviderError &&
        error.code === "PROVIDER_REJECTED" &&
        error.message ===
          "当前请求可能涉及版权限制，请更换受保护的角色、品牌或参考素材后重试",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("video provider returns a localized safe upstream failure", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({
      id: "video-3",
      status: "failed",
      error: {
        message:
          "image data 1 failed: Image exceeds the maximum allowed total pixels. Current dimensions: 6336x9504 = 60217344 pixels. Maximum allowed: 36000000 pixels. https://private.invalid sk-secret",
      },
    });
  try {
    const provider = new Token360Provider(
      {
        baseUrl: "https://example.invalid",
        apiKey: "test-only",
        catalogUrl: "https://example.invalid/models",
      },
      1_000,
    );
    await assert.rejects(
      provider.get("video-3"),
      (error: unknown) =>
        error instanceof ProviderError &&
        error.code === "PROVIDER_REJECTED" &&
        error.message ===
          "参考图片像素超过模型上限，系统已支持自动缩小，请重新提交任务" &&
        !error.message.includes("private.invalid") &&
        !error.message.includes("sk-secret"),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

function request(
  mode: CompiledGenerationRequest["mode"],
  upstreamParameters: Record<string, unknown>,
): CompiledGenerationRequest {
  return {
    modelId: "video.seedance-2-5",
    upstreamModel: "seedance-2.5",
    providerId: "token360",
    capability: "video",
    mode,
    prompt: "test",
    parameters: {},
    references: [],
    upstreamParameters,
  };
}
