/** Real local CPU ASR benchmark. Never substitutes for real filmed-media quality acceptance. */
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { readFile, writeFile, mkdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ResidentFunAsrProvider } from "../src/autocut/resident-asr.js";
import { runMedia } from "../src/autocut/media.js";
import { AUTOCUT_LIMITS } from "../src/autocut/contract.js";
if (process.env.AUTOCUT_ASR_BENCHMARK !== "1")
  throw Error("Explicit local ASR benchmark opt-in required");
const root =
  process.env.AUTOCUT_BENCH_ROOT || "H:/CodexStorage/autocut/stability/asr";
await mkdir(root, { recursive: true });
const python = process.env.AUTOCUT_ASR_PYTHON!,
  model = process.env.AUTOCUT_ASR_MODEL!,
  vad = process.env.AUTOCUT_ASR_VAD!,
  punctuation = process.env.AUTOCUT_ASR_PUNCTUATION!;
if (![python, model, vad, punctuation].every(Boolean))
  throw Error("Provisioned local CPU models are required");
const script = resolve("scripts/autocut-asr.py"),
  source =
    process.env.AUTOCUT_BENCH_SOURCE ||
    "H:/CodexStorage/autocut/poc/speech.wav";
const monitorPython = process.env.AUTOCUT_ASR_MONITOR_PYTHON || python;
execFileSync(monitorPython, ["-c", "import psutil"], {
  windowsHide: true,
  stdio: "ignore",
});
const state = join(root, "monitor-state.json"),
  stop = join(root, `monitor-stop-${Date.now()}`),
  samplePath = join(root, "samples.jsonl");
await writeFile(state, "{}");
const monitor = spawn(
  monitorPython,
  [
    resolve("scripts/autocut-process-monitor.py"),
    "--state",
    state,
    "--stop",
    stop,
    "--output",
    samplePath,
  ],
  { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
);
let monitorError = "";
monitor.stderr.on("data", (b) => {
  monitorError = (monitorError + String(b)).slice(-2000);
});
const monitorExit = new Promise<void>((r, j) => {
  monitor.once("error", j);
  monitor.once("close", () => r());
});
const provider = new ResidentFunAsrProvider(
  python,
  script,
  model,
  vad,
  punctuation,
);
const report: any = {
  source,
  sourceKind: "existing self-created TTS sample; not real filmed footage",
  operations: [],
  samples: {},
  processModelLoads: 0,
};
let phase = "oneshot",
  currentPid: number | undefined;
const syncState = setInterval(() => {
  void writeFile(
    state,
    JSON.stringify({
      phase,
      pid: phase === "oneshot" ? currentPid : provider.diagnostics.pid,
    }),
  ).catch(() => {});
}, 100);
const text = (t: any) =>
  t.segments
    .map((s: any) => s.text)
    .join("")
    .replace(/[\s，。！？、,.!?]/g, "");
let expected: string;
async function request(name: string) {
  phase = name;
  const start = performance.now(),
    result = await provider.transcribe(
      source,
      AbortSignal.timeout(AUTOCUT_LIMITS.runtimeMs),
    );
  assert.equal(text(result), expected);
  const record = {
    phase: name,
    wallMs: performance.now() - start,
    diagnostics: provider.diagnostics,
    transcript: result,
  };
  report.operations.push(record);
  await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2));
  return record;
}
async function killTree(pid: number) {
  if (process.platform === "win32") {
    const child = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    await new Promise<void>((r, j) => {
      child.once("error", j);
      child.once("close", () => r());
    });
  } else process.kill(pid, "SIGKILL");
  for (let i = 0; i < 200 && provider.diagnostics.pid === pid; i++)
    await delay(10);
  assert.notEqual(provider.diagnostics.pid, pid);
}
try {
  const started = performance.now();
  const once = spawn(
    python,
    [
      script,
      "--input",
      source,
      "--model",
      model,
      "--vad",
      vad,
      "--punctuation",
      punctuation,
    ],
    { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  currentPid = once.pid;
  let stdout = "";
  once.stdout.on("data", (b) => {
    stdout += String(b);
  });
  once.stderr.on("data", () => {});
  await new Promise<void>((r, j) => {
    once.once("error", j);
    once.once("close", (code) =>
      code === 0 ? r() : j(Error("One-shot ASR failed")),
    );
  });
  const line = stdout
    .split(/\r?\n/)
    .find((l) => l.startsWith("AUTOCUT_TRANSCRIPT="));
  assert.ok(line);
  const first = JSON.parse(line.slice("AUTOCUT_TRANSCRIPT=".length));
  expected = text(first);
  assert.equal(
    expected,
    "今天测试智能剪辑请保留完整意思并生成字幕最后检查音画是否同步",
  );
  report.operations.push({
    phase: "oneshot",
    wallMs: performance.now() - started,
    transcript: first,
  });
  await request("resident-first");
  await request("resident-hot");
  phase = "resident-idle";
  await delay(1000);
  phase = "resident-queue";
  const queueStart = performance.now();
  const order: number[] = [];
  await Promise.all(
    [0, 1].map(async (n) => {
      const result = await provider.transcribe(
        source,
        AbortSignal.timeout(AUTOCUT_LIMITS.runtimeMs),
      );
      assert.equal(text(result), expected);
      order.push(n);
    }),
  );
  assert.deepEqual(order, [0, 1]);
  assert.equal(provider.diagnostics.loads, 1);
  report.operations.push({
    phase,
    wallMs: performance.now() - queueStart,
    order,
    diagnostics: provider.diagnostics,
  });
  // An idle hard crash is not retried; only the next explicitly queued request reloads.
  phase = "resident-crash";
  await killTree(provider.diagnostics.pid!);
  assert.equal(provider.diagnostics.loads, 1);
  await request("resident-after-crash");
  assert.equal(provider.diagnostics.loads, 2);
  const long = join(root, "long-cancel-only.wav");
  await runMedia(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-threads",
      "2",
      "-stream_loop",
      "-1",
      "-i",
      source,
      "-t",
      "120",
      "-ac",
      "1",
      "-ar",
      "16000",
      "-threads",
      "2",
      "-y",
      long,
    ],
    AbortSignal.timeout(AUTOCUT_LIMITS.runtimeMs),
  );
  phase = "resident-active-cancel";
  const controller = new AbortController(),
    began = performance.now();
  const active = provider.transcribe(long, controller.signal);
  const rejected = assert.rejects(active, /benchmark active cancellation/);
  await delay(100);
  assert.ok(
    provider.diagnostics.busy,
    "Cancellation must interrupt a real active request",
  );
  const cancelledPid = provider.diagnostics.pid!,
    cancelledAt = performance.now();
  controller.abort(new Error("benchmark active cancellation"));
  await rejected;
  for (let i = 0; i < 200 && provider.diagnostics.pid === cancelledPid; i++)
    await delay(10);
  assert.notEqual(provider.diagnostics.pid, cancelledPid);
  report.activeCancelTreeExitMs = performance.now() - cancelledAt;
  await request("resident-after-cancel");
  assert.equal(provider.diagnostics.loads, 3);
  report.operations.push({
    phase: "active-cancel-and-next-request",
    totalMs: performance.now() - began,
    diagnostics: provider.diagnostics,
  });
} catch (e) {
  report.failure = e instanceof Error ? e.message : String(e);
  process.exitCode = 1;
} finally {
  clearInterval(syncState);
  report.processModelLoads = provider.diagnostics.loads;
  await provider.close();
  await writeFile(stop, "done");
  await monitorExit;
  const lines = await readFile(samplePath, "utf8").catch(() => "");
  const samples = lines
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const cpus = new Map<number, number>();
  for (const s of samples) {
    const group = (report.samples[s.phase] ||= {
      count: 0,
      maxSampledTreeRssBytes: 0,
      maxSampledTreePrivateBytes: 0,
    });
    group.count++;
    group.maxSampledTreeRssBytes = Math.max(
      group.maxSampledTreeRssBytes,
      s.processes.reduce((n: number, p: any) => n + p.rss, 0),
    );
    group.maxSampledTreePrivateBytes = Math.max(
      group.maxSampledTreePrivateBytes,
      s.processes.reduce((n: number, p: any) => n + (p.private || 0), 0),
    );
    for (const p of s.processes)
      cpus.set(p.pid, Math.max(cpus.get(p.pid) || 0, p.cpu));
  }
  report.sampledCpuSeconds = [...cpus.values()].reduce((a, b) => a + b, 0);
  report.monitorError = monitorError || undefined;
  report.sampleCount = samples.length;
  if (!samples.length) {
    report.failure ||= "Resource monitor returned no samples";
    process.exitCode = 1;
  }
  report.sourceBytes = (await stat(source)).size;
  report.resourceScope =
    "200ms process-tree samples on local host; sampled working/private set, not exact peak or production load test";
  await writeFile(join(root, "report.json"), JSON.stringify(report, null, 2));
  console.log(
    JSON.stringify(
      {
        failure: report.failure,
        sampleCount: samples.length,
        operations: report.operations.map(({ transcript, ...o }: any) => o),
        samples: report.samples,
      },
      null,
      2,
    ),
  );
}
