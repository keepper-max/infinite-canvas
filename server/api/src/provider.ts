import { autoCutTextPayload } from "./autocut/model.js";
import type { ProviderConfig } from "./config.js";
import type { CompiledGenerationRequest } from "./model-gateway.js";

export type ProviderArtifact = {
  kind: "text" | "image" | "video" | "audio";
  mimeType: string;
  url?: string;
  bytes?: Uint8Array;
  text?: string;
};
export type ProviderResult = {
  providerJobId?: string;
  billingTraceId?: string;
  status: "pending" | "running" | "completed";
  progress?: number;
  artifacts?: ProviderArtifact[];
  usage?: Record<string, unknown>;
};

export interface GenerationProvider {
  prepare?(request: CompiledGenerationRequest, signal?: AbortSignal): Promise<CompiledGenerationRequest>;
  create(
    request: CompiledGenerationRequest,
    correlationOrSignal?: string | AbortSignal,
    signal?: AbortSignal,
  ): Promise<ProviderResult>;
  get(
    providerJobId: string,
    signal?: AbortSignal,
    capability?: CompiledGenerationRequest["capability"],
  ): Promise<ProviderResult>;
  cancel(providerJobId: string, signal?: AbortSignal): Promise<void>;
  fetchVideoContent(
    providerJobId: string,
    range: string,
    signal?: AbortSignal,
  ): Promise<Response>;
}

export interface ProviderReferenceUploader {
  uploadReference(
    reference: NonNullable<CompiledGenerationRequest["references"]>[number],
    signal?: AbortSignal,
  ): Promise<string>;
}

export class ProviderError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly retryable: boolean,
    public readonly safeDetails: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export class Token360Provider implements GenerationProvider {
  constructor(
    private readonly config: ProviderConfig,
    private readonly submitTimeoutMs: number,
    private readonly referenceUploader?: ProviderReferenceUploader,
  ) {}

  async create(
    request: CompiledGenerationRequest,
    correlationOrSignal?: string | AbortSignal,
    signal?: AbortSignal,
  ): Promise<ProviderResult> {
    const correlationId =
      typeof correlationOrSignal === "string" ? correlationOrSignal : undefined;
    const requestSignal =
      correlationOrSignal instanceof AbortSignal ? correlationOrSignal : signal;
    const correlationHeaders = correlationId
      ? { "X-Trace-ID": correlationId, "X-Request-ID": correlationId }
      : undefined;
    if (!this.config.apiKey)
      throw new ProviderError(
        "PROVIDER_AUTH_FAILED",
        "模型服务尚未配置",
        false,
      );
    if (request.capability === "text") {
      const { payload, response } = await this.jsonResponse(
        "/v1/chat/completions",
        {
          model: request.upstreamModel,
          messages: [{ role: "user", content: request.prompt }],
          ...request.upstreamParameters,
          ...autoCutTextPayload(request),
        },
        requestSignal,
        "POST",
        correlationHeaders,
      );
      const text = readText(payload);
      if (!text)
        throw new ProviderError(
          "PROVIDER_REJECTED",
          "模型没有返回文本结果",
          false,
        );
      const responseId = readId(payload);
      return {
        billingTraceId: readBillingTrace(response, responseId, correlationId),
        status: "completed",
        usage: readUsage(payload, responseId),
        artifacts: [
          { kind: "text", mimeType: "text/plain; charset=utf-8", text },
        ],
      };
    }
    if (request.capability === "image") {
      const upstreamParameters = await this.stageProviderReferences(
        request.upstreamParameters,
        requestSignal,
      );
      const { payload, response } = await this.jsonResponse(
        "/v1/images/generations",
        {
          model: request.upstreamModel,
          prompt: request.prompt,
          ...upstreamParameters,
        },
        requestSignal,
        "POST",
        correlationHeaders,
      );
      const imageMimeType = ({
        png: "image/png", jpeg: "image/jpeg", webp: "image/webp",
        gif: "image/gif", svg: "image/svg+xml",
      } as Record<string, string>)[String(
        asRecord(payload).output_format || request.upstreamParameters.output_format || "png",
      )] || "image/png";
      const artifacts = readUrls(payload).map((url) => ({
        kind: "image" as const,
        mimeType: imageMimeType,
        url,
      }));
      const base64 = readBase64(payload).map((value) => ({
        kind: "image" as const,
        mimeType: imageMimeType,
        bytes: Uint8Array.from(Buffer.from(value, "base64")),
      }));
      if (!artifacts.length && !base64.length)
        throw new ProviderError(
          "PROVIDER_REJECTED",
          "模型没有返回图片结果",
          false,
        );
      const responseId = readId(payload);
      return {
        billingTraceId: readBillingTrace(response, responseId, correlationId),
        status: "completed",
        artifacts: [...artifacts, ...base64],
        usage: readUsage(payload, responseId),
      };
    }
    if (request.capability === "audio") {
      const response = await this.fetch(
        "/v1/audio/speech",
        {
          model: request.upstreamModel,
          input: request.prompt,
          ...request.upstreamParameters,
        },
        requestSignal,
        correlationHeaders,
      );
      return {
        billingTraceId: readBillingTrace(response, undefined, correlationId),
        status: "completed",
        artifacts: [
          {
            kind: "audio",
            mimeType: response.headers.get("content-type") || "audio/mpeg",
            bytes: new Uint8Array(await response.arrayBuffer()),
          },
        ],
      };
    }
    const upstreamParameters = await this.stageProviderReferences(
      request.upstreamParameters,
      requestSignal,
    );
    const { payload, response } = await this.jsonResponse(
      "/v1/videos",
      compileVideoBody({ ...request, upstreamParameters }),
      requestSignal,
      "POST",
      correlationHeaders,
    );
    const responseId = readId(payload);
    const billingTraceId = readBillingTrace(response, responseId, correlationId);
    const directUrls = uniqueMediaUrls(readUrls(payload));
    if (directUrls.length)
      return {
        billingTraceId,
        status: "completed",
        usage: readUsage(payload, responseId),
        artifacts: directUrls.map((url) => ({
          kind: "video",
          mimeType: "video/mp4",
          url,
        })),
      };
    const id = readId(payload);
    if (!id)
      throw new ProviderError(
        "PROVIDER_REJECTED",
        "模型没有返回视频任务编号",
        false,
      );
    const status = normalizeStatus(payload);
    if (status === "failed") {
      const message = readError(payload);
      const referenceTimeout = isReferenceDownloadTimeout(message);
      throw new ProviderError(
        referenceTimeout ? "PROVIDER_REFERENCE_TIMEOUT" : "PROVIDER_REJECTED",
        providerUserMessage(message, "视频生成失败"),
        referenceTimeout,
        { upstreamMessage: sanitizeProviderDetail(message) },
      );
    }
    return {
      providerJobId: id,
      billingTraceId,
      status,
      progress: readProgress(payload),
      usage: readUsage(payload, responseId),
    };
  }

  async get(
    providerJobId: string,
    signal?: AbortSignal,
  ): Promise<ProviderResult> {
    const payload = await this.json(
      `/v1/videos/${encodeURIComponent(providerJobId)}`,
      undefined,
      signal,
      "GET",
    );
    const status = normalizeStatus(payload);
    if (status === "completed") {
      const urls = uniqueMediaUrls(readUrls(payload));
      if (urls.length)
        return {
          providerJobId,
          status,
          progress: 100,
          artifacts: urls.map((url) => ({
            kind: "video",
            mimeType: "video/mp4",
            url,
          })),
          usage: readUsage(payload),
        };
      return {
        providerJobId,
        status,
        progress: 100,
        artifacts: [
          {
            kind: "video",
            mimeType: "video/mp4",
          },
        ],
        usage: readUsage(payload),
      };
    }
    if (status === "pending" || status === "running")
      return {
        providerJobId,
        status,
        progress: readProgress(payload),
        usage: readUsage(payload),
      };
    const message = readError(payload);
    const referenceTimeout = isReferenceDownloadTimeout(message);
    throw new ProviderError(
      referenceTimeout ? "PROVIDER_REFERENCE_TIMEOUT" : "PROVIDER_REJECTED",
      providerUserMessage(message, "视频生成失败"),
      referenceTimeout,
      { upstreamMessage: sanitizeProviderDetail(message) },
    );
  }

  private async stageProviderReferences(
    parameters: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    if (!this.referenceUploader) return parameters;
    const staged = { ...parameters };
    const cache = new Map<string, Promise<Record<string, unknown>>>();
    const stage = async (value: unknown) => {
      const reference = asRecord(value) as NonNullable<
        CompiledGenerationRequest["references"]
      >[number];
      const source = reference.url || reference.dataUrl;
      if (!source || source.startsWith("asset://")) return value;
      const key = reference.storageKey || source;
      let pending = cache.get(key);
      if (!pending) {
        pending = this.referenceUploader!
          .uploadReference(reference, signal)
          .then((url) => {
            const externalReference = { ...reference };
            delete externalReference.storageKey;
            delete externalReference.assetVersionId;
            delete externalReference.virtualPortraitId;
            return { ...externalReference, url, dataUrl: undefined };
          });
        cache.set(key, pending);
      }
      return pending;
    };
    if (staged.firstFrame) staged.firstFrame = await stage(staged.firstFrame);
    if (staged.lastFrame) staged.lastFrame = await stage(staged.lastFrame);
    if (Array.isArray(staged.references))
      staged.references = await Promise.all(staged.references.map(stage));
    if (Array.isArray(staged.images))
      staged.images = await Promise.all(staged.images.map(stage));
    return staged;
  }

  async cancel(providerJobId: string, signal?: AbortSignal) {
    const response = await this.raw(
      `/v1/videos/${encodeURIComponent(providerJobId)}`,
      { method: "DELETE", signal },
    );
    if (!response.ok && response.status !== 404 && response.status !== 405)
      await this.throwResponse(response);
  }

  async fetchVideoContent(
    providerJobId: string,
    range: string,
    signal?: AbortSignal,
  ) {
    return this.raw(
      `/v1/videos/${encodeURIComponent(providerJobId)}/content?format=binary`,
      {
        method: "GET",
        signal,
        headers: { Accept: "application/octet-stream", Range: range },
      },
    );
  }

  private json(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    method = "POST",
    headers?: Record<string, string>,
  ) {
    return this.jsonResponse(path, body, signal, method, headers).then(
      ({ payload }) => payload,
    );
  }
  private jsonResponse(
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    method = "POST",
    headers?: Record<string, string>,
  ) {
    return this.raw(path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
      headers:
        body === undefined
          ? headers
          : { "content-type": "application/json", ...headers },
    }).then(async (response) => {
      if (!response.ok) await this.throwResponse(response);
      return { payload: (await response.json()) as unknown, response };
    });
  }
  private fetch(
    path: string,
    body: unknown,
    signal?: AbortSignal,
    headers?: Record<string, string>,
  ) {
    return this.raw(path, {
      method: "POST",
      body: JSON.stringify(body),
      signal,
      headers: { "content-type": "application/json", ...headers },
    }).then(async (response) => {
      if (!response.ok) await this.throwResponse(response);
      return response;
    });
  }
  private async raw(path: string, init: RequestInit) {
    const timeout =
      this.submitTimeoutMs > 0
        ? AbortSignal.timeout(this.submitTimeoutMs)
        : undefined;
    const signal =
      init.signal && timeout
        ? AbortSignal.any([init.signal, timeout])
        : init.signal || timeout;
    try {
      return await fetch(`${this.config.baseUrl}${path}`, {
        ...init,
        signal,
        headers: {
          Authorization: `Bearer ${this.config.apiKey}`,
          Accept: "application/json",
          ...init.headers,
        },
      });
    } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError")
        throw new ProviderError(
          "PROVIDER_TIMEOUT",
          "模型响应超时，请稍后重试",
          true,
          { errorName: error.name },
        );
      throw new ProviderError(
        "PROVIDER_UNAVAILABLE",
        "模型服务连接失败",
        true,
        { errorName: error instanceof Error ? error.name : "UnknownError" },
      );
    }
  }
  private async throwResponse(response: Response): Promise<never> {
    const text = (await response.text()).slice(0, 2_000);
    const upstreamMessage = readError(safeJson(text));
    const billingTraceId = readBillingTrace(response);
    const traceDetails = billingTraceId ? { billingTraceId } : {};
    if (response.status === 401 || response.status === 403)
      throw new ProviderError(
        "PROVIDER_AUTH_FAILED",
        "模型服务授权失败",
        false,
        { status: response.status, ...traceDetails },
      );
    if (response.status === 429)
      throw new ProviderError(
        "PROVIDER_RATE_LIMITED",
        "模型服务繁忙，请稍后重试",
        true,
        { status: response.status, ...traceDetails },
      );
    if (response.status >= 500)
      throw new ProviderError(
        "PROVIDER_UNAVAILABLE",
        "模型服务暂时不可用",
        true,
        { status: response.status, ...traceDetails },
      );
    throw new ProviderError(
      "PROVIDER_REJECTED",
      providerUserMessage(
        upstreamMessage,
        "模型拒绝了当前请求，请检查参数和参考素材",
      ),
      false,
      {
        status: response.status,
        ...traceDetails,
        upstreamMessage: sanitizeProviderDetail(upstreamMessage),
      },
    );
  }
}

export function readBillingTrace(response: Response, responseId?: string, fallback?: string) {
  const billingId = response.headers.get("x-oneapi-request-id");
  const traceId = response.headers.get("x-trace-id");
  const requestId = response.headers.get("x-request-id");
  return billingId ||
    (traceId && traceId !== fallback ? traceId : undefined) ||
    (requestId && requestId !== fallback ? requestId : undefined) ||
    responseId || traceId || requestId || fallback;
}

function readUsage(value: unknown, providerRequestId?: string) {
  const usage = asRecord(unwrap(value).usage || asRecord(value).usage);
  if (!Object.keys(usage).length && !providerRequestId) return undefined;
  return providerRequestId && !usage.provider_request_id
    ? { ...usage, provider_request_id: providerRequestId }
    : usage;
}

function compileVideoBody(request: CompiledGenerationRequest) {
  const body: Record<string, unknown> = {
    model: request.upstreamModel,
    prompt: request.prompt,
    ...request.upstreamParameters,
  };
  const source = (value: unknown) =>
    value && typeof value === "object"
      ? (value as Record<string, unknown>).url ||
        (value as Record<string, unknown>).dataUrl
      : value;
  const frames = [
    body.firstFrame
      ? {
          type: "image_url",
          frame_type: "first_frame",
          image_url: { url: source(body.firstFrame) },
        }
      : null,
    body.lastFrame
      ? {
          type: "image_url",
          frame_type: "last_frame",
          image_url: { url: source(body.lastFrame) },
        }
      : null,
  ].filter(Boolean);
  if (frames.length) body.frame_images = frames;
  delete body.firstFrame;
  delete body.lastFrame;
  if (Array.isArray(body.references)) {
    body.input_references = body.references.map((value) => {
      const item = asRecord(value);
      const url = source(item);
      const mime = String(item.mimeType || "");
      const type = mime.startsWith("video/")
        ? "video_url"
        : mime.startsWith("audio/")
          ? "audio_url"
          : "image_url";
      return { type, [type]: { url }, role: "reference" };
    });
  }
  delete body.references;
  return body;
}
function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return { message: value };
  }
}
function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}
function unwrap(value: unknown): Record<string, unknown> {
  const record = asRecord(value);
  return asRecord(
    record.data && !Array.isArray(record.data) ? record.data : record,
  );
}
function readId(value: unknown) {
  const record = unwrap(value);
  return [record.id, record.task_id, record.job_id].find(
    (entry): entry is string => typeof entry === "string",
  );
}
function readProgress(value: unknown) {
  const n = Number(unwrap(value).progress || 0);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 0;
}
function normalizeStatus(value: unknown): ProviderResult["status"] | "failed" {
  const status = String(unwrap(value).status || "pending").toLowerCase();
  if (["completed", "succeeded", "success", "done"].includes(status))
    return "completed";
  if (["failed", "error", "cancelled", "canceled"].includes(status))
    return "failed";
  return ["processing", "running", "in_progress"].includes(status)
    ? "running"
    : "pending";
}
function readError(value: unknown): string {
  const record = asRecord(value);
  const error = asRecord(record.error);
  return (
    [record.message, record.msg, error.message, unwrap(value).message].find(
      (entry): entry is string =>
        typeof entry === "string" && Boolean(entry.trim()),
    ) || ""
  );
}
export function providerUserMessage(value: string, fallback: string) {
  const message = value.toLowerCase();
  if (/request body too large|payload too large/.test(message))
    return "模型请求体过大，请减少参考素材后重试";
  if (isReferenceDownloadTimeout(value)) return "参考素材下载超时，请重试";
  if (
    message.includes("image exceeds") &&
    message.includes("maximum allowed total pixels")
  )
    return "参考图片像素超过模型上限，系统已支持自动缩小，请重新提交任务";
  if (message.includes("video pixel count"))
    return "参考视频像素低于模型最低要求，请提高视频分辨率后重试";
  if (
    message.includes("input video") &&
    message.includes("real person")
  )
    return "参考视频可能包含真人，模型已拒绝该请求，请改用已授权的虚拟人物或非真人素材";
  if (
    message.includes("copyright") &&
    (message.includes("audio") || message.includes("music"))
  )
    return "生成音频可能涉及版权限制，请关闭生成音频后重试";
  if (message.includes("copyright"))
    return "当前请求可能涉及版权限制，请更换受保护的角色、品牌或参考素材后重试";
  if (message.includes("omni_reference_task_type"))
    return "当前生成模式与多参考参数不匹配";
  if (message.includes("first_frame") || message.includes("last_frame"))
    return "首帧或尾帧参数不符合模型要求";
  if (message.includes("parameter") && message.includes("content["))
    return "参考素材参数不符合模型要求，请检查素材规格后重试";
  if (message.includes("content") && message.includes("policy"))
    return "生成内容未通过模型安全检查";
  if (message.includes("request was rejected"))
    return "模型拒绝了当前请求，请检查提示词和参考素材后重试";
  const localized = sanitizeProviderDetail(value)
    .replace(/\b(?:Token\s*360|Running\s*Hub|RH|Volcengine|Volcano\s*Engine|Ark)\b/gi, "模型服务")
    .replace(/(?:海马云|火山(?:引擎|方舟)?|豆包云|字节跳动)/g, "模型服务");
  if (!localized) return fallback;
  if (isPredominantlyEnglish(localized))
    return isPredominantlyEnglish(fallback)
      ? "生成失败，请检查参数和参考素材后重试"
      : fallback;
  return localized;
}

function isPredominantlyEnglish(value: string) {
  const englishLetters = value.match(/[a-z]/gi)?.length || 0;
  const chineseCharacters = value.match(/[\u3400-\u9fff]/g)?.length || 0;
  return englishLetters > chineseCharacters * 2;
}

export function isReferenceDownloadTimeout(value: string) {
  const message = value.toLowerCase();
  return (
    message.includes("获取素材超时") ||
    ((message.includes("timeout") || message.includes("deadline exceeded")) &&
      (message.includes("download") || message.includes("url")))
  );
}
function sanitizeProviderDetail(value: string) {
  if (!value) return "";
  return value
    .replace(/data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+/gi, "[IMAGE DATA]")
    .replace(/bearer\s+[a-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/sk-[a-z0-9_-]+/gi, "[REDACTED]")
    .replace(/https?:\/\/\S+/gi, "[URL]")
    .slice(0, 1_000);
}
function readText(value: unknown): string {
  const record = asRecord(value);
  const choices = Array.isArray(record.choices) ? record.choices : [];
  const first = asRecord(choices[0]);
  return String(
    asRecord(first.message).content || first.text || unwrap(value).text || "",
  ).trim();
}
function dataArray(value: unknown): unknown[] {
  const record = asRecord(value);
  return Array.isArray(record.data)
    ? record.data
    : Array.isArray(unwrap(value).data)
      ? (unwrap(value).data as unknown[])
      : [];
}
function readUrls(value: unknown): string[] {
  const record = unwrap(value);
  const candidates = [
    record.video_url,
    record.result_url,
    record.url,
    asRecord(record.content).video_url,
    asRecord(record.content).url,
    ...dataArray(value).flatMap((entry) => {
      const item = asRecord(entry);
      return [item.url, item.video_url, item.result_url];
    }),
  ];
  return [
    ...new Set(
      candidates.filter(
        (entry): entry is string =>
          typeof entry === "string" && /^https?:\/\//i.test(entry),
      ),
    ),
  ];
}
function uniqueMediaUrls(urls: string[]) {
  const keys = new Set<string>();
  return urls.filter((url) => {
    let key = url;
    try {
      const parsed = new URL(url);
      key = `${parsed.origin}${parsed.pathname}`;
    } catch {
      // Keep non-URL provider values distinct by their original representation.
    }
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}
function readBase64(value: unknown): string[] {
  return dataArray(value)
    .map((entry) => asRecord(entry).b64_json)
    .filter((entry): entry is string => typeof entry === "string");
}
