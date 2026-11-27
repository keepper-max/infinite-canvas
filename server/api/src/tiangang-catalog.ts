import type { Capability, GenerationMode } from "./model-gateway.js";
import { TIANGANG_MARKET } from "./tiangang-market.js";
import { TIANGANG_LEGACY_CHAT } from "./tiangang-legacy-chat.js";

export type TiangangProtocol = "seedance" | "chat" | "image" | "async-image" | "async-video" | "minimax" | "wan3";
type Parameter = { fieldKey: string; type: string; options?: Array<string | number>; defaultValue?: unknown };
type Definition = { model: string; name: string; capability: Capability; protocol: TiangangProtocol; modes: GenerationMode[]; params: Parameter[]; limits: Record<string, unknown>; parameterMap?: Record<string, string>; priced: boolean };
const ratios = ["adaptive", "16:9", "4:3", "1:1", "3:4", "9:16", "21:9"];
const list = (fieldKey: string, options: Array<string | number>): Parameter => ({ fieldKey, type: "LIST", options });
const bool = (fieldKey: string): Parameter => ({ fieldKey, type: "BOOLEAN" });
const scalar = (fieldKey: string, type = "INT"): Parameter => ({ fieldKey, type });
const allVideoModes: GenerationMode[] = ["t2v", "i2v", "flf2v", "multiref"];
const videoParams = (resolutions: string[], durations: number[]) => [list("resolution", resolutions), { ...list("duration", durations), type: "INT" }, list("ratio", ratios), bool("generate_audio"), bool("watermark")];

export const TIANGANG_MODELS: Definition[] = [
  ...["doubao-seedance-2-5-260628", ...Object.keys(TIANGANG_MARKET).filter(x => x.startsWith("doubao-seedance-") && x !== "doubao-seedance-2-5-260628")].map(model => {
    const resolutions = [...new Set(TIANGANG_MARKET[model].modal.map(x => x.resourceSpec!).filter(x => x && x !== "4k"))];
    return { model, name: "豆包 Seedance " + (model.includes("2-5") ? "2.5" : "2.0") + (model.includes("mini") ? " Mini" : model.includes("fast") ? " Fast" : model.includes("flash") ? " Flash" : ""), capability: "video" as const, protocol: "seedance" as const, modes: allVideoModes,
      params: [...videoParams(resolutions, [5, 10]), list("omni_reference_task_type", model === "doubao-seedance-2-5-260628" ? ["auto", "reference", "extend"] : ["auto", "reference"])],
      limits: { maxImages: 30, maxVideos: 10, maxAudios: 0, maxPromptChars: 20_000, durations: [5, 10], resolutions, aspectRatios: ratios }, priced: true };
  }),
  { model: "MiniMax-H3", name: "MiniMax H3", capability: "video", protocol: "minimax", modes: allVideoModes,
    params: videoParams(["768p", "2K"], [5, 10]).filter(x => x.fieldKey !== "generate_audio").map(x => x.fieldKey === "ratio" ? { ...x, options: ratios.filter(r => r !== "adaptive") } : x), limits: { maxImages: 9, maxVideos: 3, maxAudios: 3, maxPromptChars: 7000, durations: [5, 10], resolutions: ["768p", "2K"], aspectRatios: ratios.filter(r => r !== "adaptive") }, priced: true },
  ...["wan3.0-video", "wan3.0-video-prime"].map(model => ({ model, name: model, capability: "video" as const, protocol: "wan3" as const, modes: allVideoModes,
    params: [...videoParams(["480p", "720p", "1080p"], [5, 10]), scalar("seed"), bool("prompt_extend")], limits: { maxImages: 10, maxVideos: 5, maxAudios: 5, maxPromptChars: 20_000, durations: [5, 10], resolutions: ["480p", "720p", "1080p"], aspectRatios: ratios }, priced: false })),
  ...["Wan2.2-T2V-A14B", "Wan2.2-I2V-A14B"].map(model => ({ model, name: model, capability: "video" as const, protocol: "async-video" as const, modes: (model.includes("T2V") ? ["t2v"] : ["i2v", "flf2v"]) as GenerationMode[],
    params: [...videoParams(["480p", "720p", "1080p"], [5]).filter(x => !["generate_audio", "watermark"].includes(x.fieldKey)), scalar("seed")].map(x => x.fieldKey === "ratio" ? { ...x, options: ["16:9", "9:16", "1:1", "4:3", "3:4"] } : x),
    limits: { maxImages: model.includes("T2V") ? 0 : 2, maxVideos: 0, maxAudios: 0, durations: [5], resolutions: ["480p", "720p", "1080p"], aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"] }, priced: false })),
  ...["doubao-seedream-5-0-pro-260628", "doubao-seedream-5-0-flash-260915"].map(model => ({ model, name: model.replace("doubao-", "豆包 "), capability: "image" as const, protocol: "image" as const, modes: ["t2i", "i2i"] as GenerationMode[],
    params: [list("size", ["1K", "1.5K", "2K"]), list("output_format", ["png", "jpeg"]), bool("watermark"), bool("layer_decomposition"), list("background", ["opaque", "transparent"])], limits: { maxVideos: 0, maxAudios: 0 }, priced: false })),
  ...["Qwen-Image", "Qwen-Image-Edit-2509", "Z-Image-Turbo"].map(model => ({ model, name: model, capability: "image" as const, protocol: "async-image" as const, modes: (model.includes("Edit") ? ["i2i"] : ["t2i"]) as GenerationMode[],
    params: [list("size", model === "Qwen-Image" ? ["1328*1328", "1664*928", "928*1664", "1472*1104", "1104*1472", "1056*1584"] : model.includes("Edit") ? ["1280*1280", "1024*1024", "800*1200", "1200*800", "960*1280", "1280*960", "720*1280", "1280*720", "1344*576"] : ["1024*1024", "1024*768", "768*1024"]), scalar("seed"), ...(model.startsWith("Qwen") ? [scalar("negative_prompt", "STRING")] : [])],
    limits: { maxImages: model.includes("Edit") ? 3 : 0, maxVideos: 0, maxAudios: 0 }, priced: false })),
  ...Object.entries(TIANGANG_MARKET).filter(([, x]) => x.kind === "text").map(([model, data]) => ({ model, name: model, capability: "text" as const, protocol: "chat" as const, modes: ["chat"] as GenerationMode[],
    params: [scalar("max_tokens")], limits: { ...(data.vision ? {} : { maxImages: 0 }), maxVideos: 0, maxAudios: 0 }, priced: true })),
  ...TIANGANG_LEGACY_CHAT.map(({ model, parameters }) => ({ model, name: model, capability: "text" as const, protocol: "chat" as const, modes: ["chat"] as GenerationMode[],
    params: parameters.map(key => key === "enable_thinking" ? bool(key) : scalar(key, key === "max_tokens" ? "INT" : key === "stop" ? "STRING" : "FLOAT")), limits: { ...(/VL/.test(model) ? {} : { maxImages: 0 }), maxVideos: 0, maxAudios: 0 }, priced: false })),
];

const publicName = (key: string) => (({ ratio: "aspectRatio", generate_audio: "generateAudio", output_format: "outputFormat" } as Record<string, string>)[key] || key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()));
export function tiangangCatalog() {
  return TIANGANG_MODELS.map(item => {
    const parameters = item.params.map(p => ({ key: publicName(p.fieldKey), type: p.type === "BOOLEAN" ? "boolean" : p.type === "INT" ? "integer" : p.type === "FLOAT" ? "number" : "string", ...(p.options ? { options: p.options } : {}) }));
    return { endpoint: item.model, model: item.model, display_name: item.name + (item.priced ? "" : "（待核价）"), category: "Tiangang", output_type: item.capability, params: item.params,
      default_enabled: item.priced,
      profile: { capability: item.capability, modes: item.modes, acceptedParameters: [...parameters.map(p => p.key), "firstFrame", "lastFrame", "references"], requiredParametersByMode: { ...(item.modes.includes("i2v") ? { i2v: ["firstFrame"] } : {}), ...(item.modes.includes("flf2v") ? { flf2v: ["firstFrame", "lastFrame"] } : {}), ...(item.modes.includes("multiref") ? { multiref: ["references"] } : {}), ...(item.modes.includes("i2i") ? { i2i: ["references"] } : {}) },
        limits: { ...item.limits, parameterSchema: parameters }, parameterMap: Object.fromEntries(item.params.map(p => [publicName(p.fieldKey), p.fieldKey])) } };
  });
}
