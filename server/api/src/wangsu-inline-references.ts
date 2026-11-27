import type { CompiledGenerationRequest } from "./model-gateway.js";
import type { ObjectStorage } from "./object-storage.js";
import { ProviderError } from "./provider.js";
import sharp from "sharp";

export const WANGSU_VIDEO_MAX_REQUEST_BYTES = 30 * 1024 * 1024;
export function wangsuRequestTooLarge() {
  return new ProviderError("INVALID_MODEL_PARAMETER", "参考图片编码后请求超过网宿30MiB上限，请减少参考图或使用更小的图片；未向模型提交", false);
}

export async function losslessWangsuImage(bytes: Uint8Array, mimeType: string) {
  try {
    const metadata = await sharp(bytes).metadata();
    if (metadata.format !== "png" || metadata.depth !== "uchar" || (metadata.pages || 1) > 1)
      return { bytes, mimeType };
    const encoded = await sharp(bytes).keepMetadata().webp({ lossless: true }).toBuffer();
    if (encoded.byteLength >= bytes.byteLength) return { bytes, mimeType };
    const originalPixels = await sharp(bytes).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    const encodedPixels = await sharp(encoded).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    if (!originalPixels.equals(encodedPixels)) return { bytes, mimeType };
    return { bytes: encoded, mimeType: "image/webp" };
  } catch {
    // Unsupported encodings retain their original content; never fall back to lossy encoding.
    return { bytes, mimeType };
  }
}

/** Inline only platform images already resolved by the project permission checks. */
export async function inlineWangsuImages(
  request: CompiledGenerationRequest,
  storage?: ObjectStorage,
  signal?: AbortSignal,
): Promise<CompiledGenerationRequest> {
  if (request.mode === "t2v") return request;
  const references = [];
  const images = new Map<string, string>();
  let encodedBytes = 0;
  try {
    for (const reference of request.references || []) {
      signal?.throwIfAborted();
      const used = request.mode === "i2v" ? reference.role === "first_frame"
        : request.mode === "flf2v" ? /^(first_frame|last_frame)$/.test(reference.role) : true;
      if (!used || !reference.storageKey || (reference.mimeType && !reference.mimeType.startsWith("image/"))) {
        references.push(reference);
        continue;
      }
      if (!storage) throw new Error("Reference storage is unavailable");
      let url = images.get(reference.storageKey);
      if (!url) {
        const download = await storage.openDownload(reference.storageKey, undefined, signal);
        if (!download.mimeType.startsWith("image/")) throw new Error("Invalid reference content type");
        const bytes = new Uint8Array(await new Response(download.body).arrayBuffer());
        if (!bytes.byteLength || (Number.isFinite(download.bytes) && bytes.byteLength !== download.bytes))
          throw new Error("Incomplete reference download");
        signal?.throwIfAborted();
        const optimized = await losslessWangsuImage(bytes, download.mimeType);
        signal?.throwIfAborted();
        url = `data:${optimized.mimeType.toLowerCase()};base64,${Buffer.from(optimized.bytes).toString("base64")}`;
        images.set(reference.storageKey, url);
      }
      encodedBytes += Buffer.byteLength(url, "utf8");
      if (encodedBytes > WANGSU_VIDEO_MAX_REQUEST_BYTES) throw wangsuRequestTooLarge();
      // The native adapter must not replace inline content with a MinIO signature.
      references.push({ ...reference, storageKey: undefined, dataUrl: undefined, url, mimeType: url.slice(5, url.indexOf(";")) });
    }
    return { ...request, references };
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("PROVIDER_UPLOAD_FAILED", "读取参考图片失败，未向模型提交，请检查素材后重试", true);
  }
}
