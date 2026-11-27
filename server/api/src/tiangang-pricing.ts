import { TIANGANG_MARKET, type TiangangPriceRule } from "./tiangang-market.js";

type Input = { upstreamModel: string; capability: string; usage: Record<string, unknown>; parameters?: Record<string, unknown>; inputSnapshot?: Record<string, unknown>; createdAt?: Date | string };
// Rates are public direct-customer CNY costs, not an upstream account debit receipt.
export function tiangangAmount(input: Input): string | null {
  const data = TIANGANG_MARKET[input.upstreamModel];
  if (!data || data.kind !== input.capability) return null;
  const usage = input.usage;
  const resolution = String(usage.provider_resolution || input.parameters?.resolution || "720p").toLowerCase();
  if (input.upstreamModel.startsWith("doubao-seedance-")) {
    const tokens = count(usage.completion_tokens ?? usage.total_tokens);
    if (tokens === null || tokens <= 0) return null;
    const refs = input.inputSnapshot?.references;
    const withVideo = Array.isArray(refs) && refs.some(ref => ref && typeof ref === "object" && (String(ref.mimeType || "").startsWith("video/") || (!ref.mimeType && ["video_input", "video_extension"].includes(String(ref.role)))));
    const rate = data.modal.find(x => x.resourceSpec?.toLowerCase() === resolution && x.priceComponent === (withVideo ? "video_input" : "video_no_input"));
    return sum([[tokens, rate?.directUnitPrice]], 1_000_000n);
  }
  if (input.upstreamModel === "MiniMax-H3") {
    const seconds = count(usage.output_seconds), video = count(usage.input_seconds), images = count(usage.input_image_count);
    if (seconds === null || seconds <= 0 || video === null || images === null) return null;
    const rate = (component: string) => data.media?.find(x => x.taskType === "generation" && x.resourceSpec === resolution && x.priceComponent === component)?.directUnitPrice;
    return sum([[seconds, rate("output_video")], [video, rate("input_video")], [images, rate("input_image")]], 1n);
  }
  if (input.capability !== "text") return null;
  const prompt = count(usage.prompt_tokens ?? usage.input_tokens), completion = count(usage.completion_tokens ?? usage.output_tokens);
  if (prompt === null || completion === null || prompt + completion === 0) return null;
  const details = record(usage.prompt_tokens_details);
  const cached = count(details.cached_tokens ?? usage.prompt_cache_hit_tokens ?? 0);
  if (cached === null || cached > prompt) return null;
  if (Number(usage.cache_creation_input_tokens || 0) !== 0 || Number(record(usage.cache_creation).ephemeral_5m_input_tokens || 0) !== 0 || Number(record(usage.cache_creation).ephemeral_1h_input_tokens || 0) !== 0) return null;
  const at = usage.provider_completed_at || input.createdAt;
  const date = new Date(typeof at === "string" || typeof at === "number" ? at : at instanceof Date ? at : "invalid");
  const timeDependent = new Set(data.rules.map(x => x.beginTime + x.endTime)).size > 1;
  if (timeDependent && !Number.isFinite(date.getTime())) return null;
  const time = Number.isFinite(date.getTime()) ? new Date(date.getTime() + 8 * 3600_000).toISOString().slice(11, 19) : "12:00:00";
  const rate = (component: string) => selectRate(data.rules, component, prompt, time)?.directUnitPrice;
  const cacheRate = rate("cache_read") ?? rate("cache_create");
  return sum([[prompt - cached, rate("input")], [completion, rate("output")], [cached, cacheRate]], 1_000_000n);
}
function selectRate(rules: TiangangPriceRule[], component: string, tokens: number, time: string) {
  const rows = rules.filter(x => x.priceComponent === component && tokens >= Number(x.rangeMin || 0) && tokens < Number(x.rangeMax || Number.MAX_SAFE_INTEGER) && time >= x.beginTime && (time < x.endTime || x.endTime === "23:59:59"));
  return rows.length === 1 ? rows[0] : undefined;
}
function count(value: unknown): number | null {
  if ((typeof value !== "number" && typeof value !== "string") || !/^\d+$/.test(String(value))) return null;
  const n = Number(value); return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function sum(parts: Array<[number, number | null | undefined]>, divisor: bigint) {
  let amount = 0n;
  for (const [units, rate] of parts) {
    if (units === 0) continue;
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate < 0) return null;
    amount += BigInt(units) * BigInt(Math.round(rate * 100_000_000));
  }
  const whole = amount / divisor;
  if (amount > 0n && whole === 0n) return null; // Never represent a nonzero cost as free at ledger precision.
  return `${whole / 100_000_000n}.${String(whole % 100_000_000n).padStart(8, "0")}`.replace(/\.?0+$/, "");
}
function record(value: unknown): Record<string, unknown> { return value && typeof value === "object" ? value as Record<string, unknown> : {}; }
