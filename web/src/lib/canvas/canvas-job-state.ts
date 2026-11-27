import type { CanvasNodeData } from "@/types/canvas";

export function matchesCanvasJob(node: CanvasNodeData, event: { nodeId?: string; jobId: string }) {
    return node.id === event.nodeId || (node.type === "video" && node.metadata?.videoTaskProvider === "managed" && node.metadata.videoTaskId === event.jobId);
}

export function failVideoResult(nodes: CanvasNodeData[], resultId: string, message: string): CanvasNodeData[] {
    return nodes.map(node => node.id === resultId
        ? { ...node, metadata: { ...node.metadata, status: "error", errorDetails: message, jobStatusMessage: message } }
        : node);
}
