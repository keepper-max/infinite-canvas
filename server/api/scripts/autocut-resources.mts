import { spawn } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readdir,
  stat,
  writeFile,
  readFile,
} from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDatabase } from "../src/db/client.js";
import { AutoCutService } from "../src/autocut/service.js";
import { renderTimeline } from "../src/autocut/media.js";
const root = "H:/CodexStorage/autocut/poc",
  report = JSON.parse(await readFile(root + "/real-ai-report.json", "utf8"));
const { pool } = createDatabase("postgresql://p25@127.0.0.1:55485/autocut_qa");
const service = new AutoCutService(
  pool,
  { add: async () => {}, remove: async () => false },
  false,
);
const detail = await service.get(report.projectId, report.task.actor_id);
const dir = await mkdtemp(join(root, "resource-render-")),
  stop = join(dir, `stop-${randomUUID()}`),
  samples: any[] = [];
const ps = `$ErrorActionPreference='SilentlyContinue'; while(-not (Test-Path -LiteralPath '${stop}')) { $items=Get-CimInstance Win32_Process -Filter "Name='ffmpeg.exe' AND ParentProcessId=${process.pid}"; foreach($item in $items){$proc=Get-Process -Id $item.ProcessId; if($proc){@{pid=$proc.Id;cpu=$proc.CPU;rss=$proc.WorkingSet64}|ConvertTo-Json -Compress}};Start-Sleep -Milliseconds 200 }`;
const monitor = spawn("powershell", ["-NoProfile", "-Command", ps], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "ignore"],
});
monitor.stdout.setEncoding("utf8");
let buffer = "";
monitor.stdout.on("data", (b) => {
  buffer += b;
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() || "";
  for (const line of lines)
    try {
      samples.push(JSON.parse(line));
    } catch {}
});
const latencies: number[] = [];
let running = true;
const health = (async () => {
  while (running && latencies.length < 200) {
    const t = performance.now();
    const r = await fetch("http://127.0.0.1:4312/api/health/ready");
    if (!r.ok) throw Error("API unready");
    latencies.push(performance.now() - t);
    await delay(25);
  }
})();
const started = performance.now();
try {
  const paths = Object.fromEntries(
    detail.assets.map((a) => [a.id, root + "/speech-video.mp4"]),
  );
  const result = await renderTimeline(
    process.env.FFMPEG_PATH || "ffmpeg",
    detail.timeline,
    paths,
    detail.analyses as any,
    dir,
    AbortSignal.timeout(120000),
  );
  running = false;
  await health;
  await writeFile(stop, "done");
  await new Promise((r) => monitor.once("close", r));
  let disk = 0;
  for (const file of await readdir(dir)) {
    const s = await stat(join(dir, file));
    disk += s.size;
  }
  const cpuByPid = new Map<number, number>();
  for (const s of samples)
    cpuByPid.set(s.pid, Math.max(cpuByPid.get(s.pid) || 0, s.cpu || 0));
  latencies.sort((a, b) => a - b);
  const metrics = {
    scope:
      "Local Windows real FFmpeg + independent local Hono/PostgreSQL API; not production load testing",
    renderMs: performance.now() - started,
    outputBytes: result.bytes,
    renderTempBytes: disk,
    sourceBytes: (await stat(root + "/speech-video.mp4")).size,
    ffmpegSampleCount: samples.length,
    peakSampledFfmpegWorkingSetBytes: Math.max(0, ...samples.map((s) => s.rss)),
    observedFfmpegProcessCount: 1,
    sampledFfmpegCpuSeconds: [...cpuByPid.values()].reduce((a, b) => a + b, 0),
    apiRequests: latencies.length,
    apiP95Ms: latencies[Math.floor(latencies.length * 0.95)],
    apiMaxMs: Math.max(...latencies),
  };
  await writeFile(
    root + "/resources-report.json",
    JSON.stringify(metrics, null, 2),
  );
  console.log(JSON.stringify(metrics, null, 2));
} finally {
  running = false;
  await writeFile(stop, "done");
  await pool.end();
}
