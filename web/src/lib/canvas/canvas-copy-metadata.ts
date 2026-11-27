import type { CanvasNodeMetadata } from "@/types/canvas";

/** A copy retains its assets and settings, but never owns the source's running job. */
export function copyCanvasNodeMetadata(metadata?: CanvasNodeMetadata): CanvasNodeMetadata | undefined {
    if (!metadata) return undefined;
    const { videoTaskId, videoTaskProvider, generationJobId, jobProgress, jobStatusMessage, errorDetails, ...copy } = metadata;
    const hasOutput = Boolean(copy.content || copy.storageKey || copy.assetVersionId || copy.images?.some(image => image.content || image.storageKey || image.assetVersionId) || copy.texts?.some(text => text.content));
    return {
        ...copy,
        status: hasOutput ? "success" : "idle",
        ...(copy.images ? { images: copy.images.map(({ generationJobId, errorDetails, ...image }) => ({ ...image, status: image.content || image.storageKey || image.assetVersionId ? "success" as const : "idle" as const })) } : {}),
        ...(copy.texts ? { texts: copy.texts.map(({ errorDetails, ...text }) => ({ ...text, status: text.content ? "success" as const : "idle" as const })) } : {}),
    };
}
