import type { ProviderConfig } from "./config.js";
import type { CompiledGenerationRequest } from "./model-gateway.js";
import type { ObjectStorage } from "./object-storage.js";
import { autoCutTextPayload } from "./autocut/model.js";
import { ProviderError, providerUserMessage, type ProviderArtifact, type ProviderResult } from "./provider.js";
import { VolcengineArkProvider } from "./volcengine-ark-provider.js";
import { TIANGANG_MODELS, type TiangangProtocol } from "./tiangang-catalog.js";

const source = "tiangang_public_direct_2026-11-26";
export class TiangangProvider extends VolcengineArkProvider {
  constructor(private readonly tiangangConfig: ProviderConfig & { chatBaseUrl?: string }, private readonly tiangangTimeout: number, private readonly tiangangStorage?: ObjectStorage) {
    super(tiangangConfig, tiangangTimeout, tiangangStorage, source, false);
  }
  async create(request: CompiledGenerationRequest, correlationOrSignal?: string | AbortSignal, signal?: AbortSignal): Promise<ProviderResult> {
    const definition = TIANGANG_MODELS.find(x => x.model === request.upstreamModel);
    if (!definition || definition.capability !== request.capability) throw new ProviderError("PROVIDER_SCHEMA_UNSUPPORTED", "天罡暂不支持所选模型或能力", false);
    if (definition.protocol === "seedance") return super.create(request, correlationOrSignal, signal);
    const requestSignal = correlationOrSignal instanceof AbortSignal ? correlationOrSignal : signal;
    const p = { ...request.upstreamParameters };
    delete p.references; delete p.firstFrame; delete p.lastFrame;
    if (definition.protocol === "chat") {
      const images = await Promise.all((request.references || []).filter(x => String(x.mimeType || "").startsWith("image/")).map(async x => ({ type: "image_url", image_url: { url: await this.reference(x) } })));
      const messages = [{ role: "user", content: images.length ? [{ type: "text", text: request.prompt }, ...images] : request.prompt }];
      const value = await this.request("/v1/chat/completions", { model: request.upstreamModel, messages, ...p, ...autoCutTextPayload(request), stream: false }, requestSignal, true);
      const message = record(record(Array.isArray(value.choices) ? value.choices[0] : undefined).message);
      const text = string(message.content), usage = receipt(value);
      if (!text) throw new ProviderError("PROVIDER_RESULT_MISSING", "天罡未返回文本结果", false, { usage });
      return { status: "completed", billingTraceId: string(value.id), usage, artifacts: [{ kind: "text", mimeType: "text/plain; charset=utf-8", text }] };
    }
    if (definition.protocol === "image" || definition.protocol === "async-image") {
      const images = await Promise.all((request.mode === "i2i" ? request.references || [] : []).map(x => this.reference(x)));
      const body: Record<string, unknown> = { model: request.upstreamModel, prompt: request.prompt, ...p };
      if (definition.protocol === "image") {
        body.response_format = "url";
        if (images.length) body.image = images.length === 1 ? images[0] : images;
      } else {
        body.image_size = body.size; delete body.size;
        images.forEach((url, i) => { body[i === 0 ? "image" : "image" + (i + 1)] = url; });
      }
      const value = await this.request("/v1/images/generations", body, requestSignal);
      if (value.taskId) {
        if (definition.protocol !== "async-image") throw new ProviderError("PROVIDER_RESULT_MISSING", "图片接口返回了未支持的异步任务格式", false, { usage: receipt(value) });
        return taskResult("async-image", string(value.taskId), value);
      }
      const rows = Array.isArray(value.data) ? value.data : [];
      const artifacts: ProviderArtifact[] = rows.flatMap((item): ProviderArtifact[] => {
        const row = record(item), mimeType = String(row.output_format || p.output_format || "png") === "jpeg" ? "image/jpeg" : "image/png";
        if (row.url) return [{ kind: "image" as const, mimeType, url: string(row.url) }];
        if (row.b64_json) return [{ kind: "image" as const, mimeType, bytes: Buffer.from(string(row.b64_json), "base64") }];
        return [];
      });
      const usage = { ...receipt(value), generated_images: artifacts.length, input_images: images.length };
      if (!artifacts.length) throw new ProviderError("PROVIDER_RESULT_MISSING", "天罡未返回图片结果", false, { usage });
      return { status: "completed", usage, artifacts, billingTraceId: string(value.id) || undefined };
    }
    const native: Record<string, unknown> = await this.videoRequestBody(request);
    const content = native.content as Array<Record<string, unknown>>;
    if (definition.protocol === "minimax") {
      const value = await this.request("/v2/video_generation", { model: request.upstreamModel, content, duration: p.duration, resolution: string(p.resolution || "768p").toUpperCase(), ratio: native.ratio || "16:9", aigc_watermark: p.watermark ?? false }, requestSignal);
      return taskResult("minimax", string(value.task_id || record(value.task).id), value);
    }
    if (definition.protocol === "wan3") {
      const parameters: Record<string, unknown> = { ...p, resolution: string(p.resolution || "1080p").toUpperCase(), ratio: native.ratio || "adaptive", audio: p.generate_audio ?? true };
      delete parameters.generate_audio;
      const media = content.filter(x => x.type !== "text").map(x => ({ type: x.role, url: record(x[string(x.type)]).url }));
      const value = await this.request("/api/v1/services/aigc/video-generation/video-synthesis", { model: request.upstreamModel, input: { prompt: request.prompt, ...(media.length ? { media } : {}) }, parameters }, requestSignal);
      return taskResult("wan3", string(record(value.output).task_id), value);
    }
    const parameters: Record<string, unknown> = { duration: p.duration, ...(p.seed !== undefined ? { seed: String(p.seed) } : {}), size: wan22Size(string(p.resolution || "720p"), string(p.ratio || "16:9")) };
    const value = await this.request("/v1/video/generations", { model: request.upstreamModel, content, parameters }, requestSignal);
    return taskResult("async-video", string(value.taskId), value);
  }
  async get(providerJobId: string, signal?: AbortSignal): Promise<ProviderResult> {
    const route = /^tg:(async-image|async-video|minimax|wan3):(.+)$/.exec(providerJobId);
    if (!route) return super.get(providerJobId, signal);
    const [, kind, encoded] = route, id = decodeURIComponent(encoded);
    const path = kind === "minimax" ? "/v2/query/video_generation/" : kind === "wan3" ? "/api/v1/tasks/" : "/v1/tasks/";
    const value = await this.request(path + encodeURIComponent(id), undefined, signal);
    const task = kind === "minimax" && value.task ? record(value.task) : kind === "wan3" ? record(value.output) : value;
    const usage = receipt({ ...value, usage: task.usage || value.usage, resolution: task.resolution || value.resolution, updated_at: task.updated_at || value.updated_at }, id);
    const status = string(task.status || task.task_status || task.taskStatus).toLowerCase();
    if (["failed", "canceled", "cancelled", "unknown"].includes(status)) throw new ProviderError("PROVIDER_REJECTED", providerUserMessage(string(record(task.error).message || task.message), "天罡任务失败或不可用"), false, { usage });
    if (["pending", "queued", "suspended", "running"].includes(status)) return { providerJobId, status: status === "running" ? "running" : "pending", progress: 10, usage };
    if (!["succeeded", "completed", "success"].includes(status)) throw new ProviderError("PROVIDER_RESULT_MISSING", "天罡返回了无法识别的任务状态", false, { usage });
    const url = string(record(task.content).url || record(task.content).video_url || task.video_url || task.url);
    if (!url) throw new ProviderError("PROVIDER_RESULT_MISSING", "天罡任务已完成，但未返回结果地址", false, { usage });
    const image = kind === "async-image";
    return { providerJobId, status: "completed", progress: 100, usage: { ...usage, ...(image ? { generated_images: 1 } : {}) }, artifacts: [{ kind: image ? "image" : "video", mimeType: image ? imageMime(url) : "video/mp4", url }] };
  }
  async cancel(providerJobId: string, signal?: AbortSignal) {
    // These task APIs document no cancellation endpoint. Do not invent a DELETE;
    // local cancellation retains accepted usage for the existing reconciliation.
    if (!providerJobId.startsWith("tg:")) await super.cancel(providerJobId, signal);
  }
  protected async json(path: string, init: RequestInit): Promise<unknown> { return unwrap(await super.json(path, init)); }
  private async reference(reference: NonNullable<CompiledGenerationRequest["references"]>[number]) {
    if (reference.storageKey && this.tiangangStorage) return this.tiangangStorage.createDownloadUrl(reference.storageKey);
    const value = reference.url || reference.dataUrl;
    if (!value || !/^(https?:\/\/|data:image\/)/.test(value)) throw new ProviderError("PROVIDER_SCHEMA_UNSUPPORTED", "参考素材无法提供给天罡", false);
    return value;
  }
  private async request(path: string, body?: Record<string, unknown>, signal?: AbortSignal, chat = false): Promise<Record<string, unknown>> {
    if (!this.tiangangConfig.apiKey) throw new ProviderError("PROVIDER_AUTH_FAILED", "天罡尚未配置密钥", false);
    const timeout = this.tiangangTimeout > 0 ? AbortSignal.timeout(this.tiangangTimeout) : undefined;
    const base = chat ? this.tiangangConfig.chatBaseUrl || "https://api.tiangangaitp.com" : new URL(this.tiangangConfig.baseUrl).origin;
    let response: Response;
    try { response = await fetch(base.replace(/\/$/, "") + path, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${this.tiangangConfig.apiKey}`, "Content-Type": "application/json", Accept: "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}), signal: signal && timeout ? AbortSignal.any([signal, timeout]) : signal || timeout }); }
    catch (error) { if (signal?.aborted) throw error; throw new ProviderError("PROVIDER_UNAVAILABLE", "天罡服务连接失败或超时", true); }
    if (!response.ok) {
      const auth = [401, 403].includes(response.status);
      throw new ProviderError(auth ? "PROVIDER_AUTH_FAILED" : response.status === 429 ? "PROVIDER_RATE_LIMITED" : "PROVIDER_REJECTED", auth ? "天罡模型授权失败" : "天罡请求失败，请核对模型权限和参数", response.status === 429 || response.status >= 500, { status: response.status });
    }
    const value = record(unwrap(await response.json()));
    if (value.error || (value.code && !value.output && !value.data && !value.taskId && !value.task_id)) throw new ProviderError("PROVIDER_REJECTED", providerUserMessage(string(record(value.error).message || value.message), "天罡拒绝了当前请求"), false, { providerCode: String(value.code || record(value.error).code || "") });
    return value;
  }
}
function unwrap(payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || !("code" in payload) || !("data" in payload)) return payload;
  const envelope = payload as Record<string, unknown>;
  if (Number(envelope.code) === 100000 && envelope.data && typeof envelope.data === "object") return envelope.data;
  throw new ProviderError("PROVIDER_REJECTED", providerUserMessage(string(envelope.msg || envelope.message), "天罡未返回有效结果"), false, { providerCode: String(envelope.code ?? "") });
}
function taskResult(kind: Extract<TiangangProtocol, "async-image" | "async-video" | "minimax" | "wan3">, id: string, value: Record<string, unknown>): ProviderResult {
  if (!id) throw new ProviderError("PROVIDER_RESULT_MISSING", "天罡未返回任务编号", false, { usage: receipt(value) });
  return { providerJobId: `tg:${kind}:${encodeURIComponent(id)}`, billingTraceId: id, status: "pending", progress: 1, usage: receipt(value, id) };
}
function receipt(value: Record<string, unknown>, id?: string): Record<string, unknown> {
  return { ...record(value.usage), currency: "CNY", billing_amount_source: source, ...(id ? { provider_request_id: id } : {}), provider_completed_at: typeof value.updated_at === "number" ? new Date(value.updated_at * 1000).toISOString() : new Date().toISOString(), ...(value.resolution ? { provider_resolution: value.resolution } : {}) };
}
function wan22Size(resolution: string, ratio: string) {
  const sizes: Record<string, Record<string, string>> = { "480p": { "16:9": "832*480", "9:16": "480*832", "1:1": "640*640" }, "720p": { "16:9": "1280*720", "9:16": "720*1280", "1:1": "960*960", "4:3": "1088*832", "3:4": "832*1088" }, "1080p": { "16:9": "1920*1080", "9:16": "1080*1920", "1:1": "1440*1440", "4:3": "1632*1248", "3:4": "1248*1632" } };
  const size = sizes[resolution.toLowerCase()]?.[ratio];
  if (!size) throw new ProviderError("PROVIDER_SCHEMA_UNSUPPORTED", "该万相型号不支持所选分辨率与比例组合", false);
  return size;
}
function imageMime(url: string) { try { return /\.jpe?g$/i.test(new URL(url).pathname) ? "image/jpeg" : /\.webp$/i.test(new URL(url).pathname) ? "image/webp" : "image/png"; } catch { return "image/png"; } }
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
function string(value: unknown) { return typeof value === "string" ? value : ""; }
