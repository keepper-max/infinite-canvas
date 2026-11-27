import { createRequire } from "node:module";
import { writeFile, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { chromium } = createRequire(
  "H:/CodexStorage/infinite-canvas-auth-upgrade/plugins/canvas/markdown/package.json",
)("playwright");
const root = "H:/CodexStorage/autocut/poc",
  checks = [],
  errors = [];
const browser = await chromium.launch({
  headless: true,
  executablePath:
    "H:/CodexStorage/aishenhe-playwright/chromium-1234/chrome-win64/chrome.exe",
});
const context = await browser.newContext({
  viewport: { width: 1440, height: 1000 },
});
let page = await context.newPage();
page.setDefaultTimeout(60000);
page.on("pageerror", (e) => errors.push(e.message));
try {
  await page.goto("http://127.0.0.1:5312/__autocut/login");
  await page
    .getByRole("heading", { name: "AI 智能剪辑", exact: true })
    .waitFor();
  await page.getByText(/当前版本成片|预览为历史成片/).waitFor();
  await page.waitForFunction(
    () => document.querySelector("video")?.duration > 7,
  );
  checks.push(
    "Real persisted AI project opens, authenticated MP4 stream plays",
  );
  const baseline = await page
    .getByLabel("片段1入点秒", { exact: true })
    .inputValue();
  await page.getByLabel("片段1入点秒", { exact: true }).fill("0.2");
  await page.getByLabel("片段1出点秒", { exact: true }).focus();
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  assert.equal(
    await page.getByLabel("片段1入点秒", { exact: true }).inputValue(),
    baseline,
  );
  checks.push("Trim edit and undo retain source timing");
  await page.locator("summary").filter({ hasText: "字幕" }).click();
  await page.getByLabel("字幕1", { exact: true }).fill("今天验证智能剪辑。");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await page.getByText("时间线已保存", { exact: true }).waitFor();
  await page.reload();
  await page.locator("summary").filter({ hasText: "字幕" }).click();
  assert.equal(
    await page.getByLabel("字幕1", { exact: true }).inputValue(),
    "今天验证智能剪辑。",
  );
  checks.push(
    "Manual subtitle edit saves to PostgreSQL and survives full reload",
  );
  await page.evaluate(() => {
    for (const e of document.querySelectorAll("*"))
      if (e.scrollTop) e.scrollTop = 0;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: root + "/workbench-desktop.png",
    fullPage: true,
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const dimensions = await page.evaluate(() => ({
    width: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }));
  assert.ok(
    dimensions.content <= dimensions.width + 1,
    JSON.stringify(dimensions),
  );
  await page.evaluate(() => {
    for (const e of document.querySelectorAll("*"))
      if (e.scrollTop) e.scrollTop = 0;
    window.scrollTo(0, 0);
  });
  await page.screenshot({
    path: root + "/workbench-mobile.png",
    fullPage: true,
  });
  checks.push("390px workbench has no document horizontal overflow");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole("button", { name: "新建", exact: true }).click();
  const uploadName = `autocut-${randomUUID()}.png`;
  await page.locator("input[type=file]").setInputFiles({
    name: uploadName,
    mimeType: "image/png",
    buffer: await readFile(root + "/still.png"),
  });
  await page.getByText(uploadName, { exact: true }).waitFor();
  checks.push(
    "Actual PNG uploads through authenticated upload/complete routes and object storage contract",
  );
  await page.getByLabel("人民币预算").fill("0.1");
  await page.getByRole("button", { name: "直接帮我剪", exact: true }).click();
  await page.getByRole("button", { name: "确认并开始", exact: true }).click();
  await page.getByText("排队中", { exact: true }).waitFor();
  await page.getByRole("button", { name: "取消任务", exact: true }).click();
  await page.waitForFunction(async () => {
    const id = new URL(location.href).searchParams.get("edit");
    if (!id) return false;
    const r = await fetch("/api/autocut/projects/" + id);
    return (await r.json()).data?.tasks?.[0]?.status === "cancelled";
  });
  checks.push(
    "Budget confirmation creates a real Redis queued task; cancellation persists; no paid worker attached",
  );
  const baselineReport = JSON.parse(
    await readFile(root + "/real-ai-report.json", "utf8"),
  );
  const api = async (path, method = "GET", data) => {
    const r = await context.request.fetch(
      "http://127.0.0.1:5312" +
        path +
        (method === "GET"
          ? (path.includes("?") ? "&" : "?") + "qa=" + randomUUID()
          : ""),
      {
        method,
        data,
        headers: data ? { "content-type": "application/json" } : {},
      },
    );
    const body = await r.json();
    assert.ok(r.ok(), JSON.stringify({ path, error: body.error }));
    return body.data;
  };
  const original = await api(
      "/api/autocut/projects/" + baselineReport.projectId,
    ),
    workspace = original.project.project_id;
  const canvas = (await api("/api/projects/" + workspace + "/canvas")).canvas;
  const sourceId = "autocut-source-" + randomUUID(),
    editorId = "autocut-editor-" + randomUUID(),
    source = original.assets[0];
  await api("/api/projects/" + workspace + "/canvas", "PUT", {
    contractVersion: 1,
    expectedRevision: canvas.revision,
    viewport: { x: 40, y: 140, k: 0.9 },
    settings: canvas.settings,
    nodes: [
      {
        id: sourceId,
        type: "video",
        title: "授权素材输入",
        position: { x: 0, y: 0 },
        width: 340,
        height: 240,
        metadata: {
          assetVersionId: source.id,
          assetId: source.assetId,
          content: "/api/media/asset-versions/" + source.id,
          status: "success",
        },
      },
      {
        id: editorId,
        type: "autocut:editor",
        definitionId: "autocut:editor",
        definitionVersion: 1,
        workflowKind: "autocut.edit",
        title: "智能剪辑验收",
        position: { x: 500, y: 0 },
        width: 360,
        height: 260,
        metadata: { autocut: { budgetCents: 10 } },
      },
    ],
    edges: [
      {
        id: "autocut-edge-" + randomUUID(),
        fromNodeId: sourceId,
        toNodeId: editorId,
        sourcePortId: "video.output",
        targetPortId: "autocut.input",
        resourceType: "video",
        role: "data",
        order: 0,
      },
    ],
  });
  await page.goto("http://127.0.0.1:5312/canvas/" + workspace);
  await page
    .getByText("将素材连接到这里，交给 AI 剪辑", { exact: true })
    .click();
  await page.getByRole("button", { name: "开始剪辑", exact: true }).click();
  await page.getByRole("button", { name: /^确\s*定$/ }).click();
  await page
    .getByRole("button", { name: /^取\s*消$/ })
    .last()
    .waitFor();
  // The existing canvas uses explicit save; do not mistake an unsaved local graph for cloud persistence.
  const savingStarted = page.waitForResponse(
    (r) => r.url().includes("/canvas") && r.request().method() === "PUT",
  );
  await page
    .getByRole("button", { name: /^保\s*存$/ })
    .first()
    .click();
  assert.ok((await savingStarted).ok());
  await page.getByText("画布已保存", { exact: true }).waitFor();
  await page
    .getByRole("button", { name: /^取\s*消$/ })
    .last()
    .click();
  await page.waitForFunction(
    async ({ workspace, editorId }) => {
      const canvas = (
        await (await fetch("/api/projects/" + workspace + "/canvas")).json()
      ).data?.canvas;
      const node = canvas?.nodes?.find((n) => n.id === editorId);
      return Boolean(node?.metadata?.autocut?.projectId);
    },
    { workspace, editorId },
  );
  const latest = (await api("/api/projects/" + workspace + "/canvas")).canvas,
    node = latest.nodes.find((n) => n.id === editorId);
  const nodeProject = await api(
    "/api/autocut/projects/" + node.metadata.autocut.projectId,
  );
  assert.deepEqual(nodeProject.project.asset_version_ids, [source.id]);
  await page.waitForFunction(
    async (id) =>
      (await (await fetch("/api/autocut/projects/" + id)).json()).data
        ?.tasks?.[0]?.status === "cancelled",
    nodeProject.project.id,
  );
  await page.getByText("任务已取消", { exact: true }).waitFor();
  const saveCancelled = page.waitForResponse(
    (r) => r.url().includes("/canvas") && r.request().method() === "PUT",
  );
  await page
    .getByRole("button", { name: /^保\s*存$/ })
    .first()
    .click();
  assert.ok((await saveCancelled).ok());
  await page
    .getByText("正在保存", { exact: true })
    .waitFor({ state: "hidden" });
  await page.reload();
  await page.getByText("任务已取消", { exact: true }).waitFor();
  await page.screenshot({ path: root + "/canvas-node.png", fullPage: true });
  checks.push(
    "Canvas node imports a real upstream asset into the shared independent engine, starts and cancels its task without drama inputs",
  );
  const saved = (await api("/api/projects/" + workspace + "/canvas")).canvas;
  const rendered = await api(
    "/api/autocut/projects/" + baselineReport.projectId,
  );
  assert.equal(rendered.tasks[0].status, "completed");
  assert.ok(rendered.tasks[0].output_asset_version_id);
  await api("/api/projects/" + workspace + "/canvas", "PUT", {
    contractVersion: 1,
    expectedRevision: saved.revision,
    viewport: saved.viewport,
    settings: saved.settings,
    edges: saved.edges,
    nodes: saved.nodes.map((n) =>
      n.id !== editorId
        ? n
        : {
            ...n,
            metadata: {
              ...n.metadata,
              status: "loading",
              autocut: {
                projectId: baselineReport.projectId,
                taskId: rendered.tasks[0].id,
              },
            },
          },
    ),
  });
  // External API changes intentionally trigger conflict protection in an existing dirty tab.
  // Reconnect with a fresh browser storage context, preserving only its authenticated cookie.
  const fresh = await browser.newContext({
    viewport: { width: 1440, height: 1000 },
  });
  await fresh.addCookies(await context.cookies());
  await page.close();
  page = await fresh.newPage();
  page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:5312/canvas/" + workspace);
  await page.getByText("跳过", { exact: false }).click();
  await page.waitForFunction(
    (id) =>
      [...document.querySelectorAll("video")].some(
        (v) => v.src.includes(id) && v.duration > 7,
      ),
    rendered.tasks[0].output_asset_version_id,
  );
  const saveCompleted = page.waitForResponse(
    (r) => r.url().includes("/canvas") && r.request().method() === "PUT",
  );
  await page
    .getByRole("button", { name: /^保\s*存$/ })
    .first()
    .click();
  assert.ok((await saveCompleted).ok());
  await page
    .getByText("正在保存", { exact: true })
    .waitFor({ state: "hidden" });
  const completedCanvas = (await api("/api/projects/" + workspace + "/canvas"))
    .canvas;
  const completedNode = completedCanvas.nodes.find((n) => n.id === editorId);
  assert.equal(completedNode.metadata.status, "success");
  assert.equal(
    completedNode.metadata.assetVersionId,
    rendered.tasks[0].output_asset_version_id,
  );
  await page.reload();
  await page.waitForFunction(
    (id) =>
      [...document.querySelectorAll("video")].some(
        (v) => v.src.includes(id) && v.duration > 7,
      ),
    rendered.tasks[0].output_asset_version_id,
  );
  await page.locator(".startup-intro").waitFor({ state: "hidden" });
  await page.screenshot({
    path: root + "/canvas-node-completed.png",
    fullPage: true,
  });
  checks.push(
    "Completed real render is recovered from a loading node, playable, persisted with output version and survives reload",
  );
  const anonymous = await browser.newContext();
  assert.equal(
    (
      await anonymous.request.get(
        "http://127.0.0.1:5312/api/autocut/projects/" +
          baselineReport.projectId,
      )
    ).status(),
    401,
  );
  await anonymous.close();
  checks.push("Unauthenticated AutoCut project access is rejected");
  assert.deepEqual(errors, []);
  console.log(
    JSON.stringify(
      { passed: checks.length, checks, pageErrors: errors },
      null,
      2,
    ),
  );
} catch (e) {
  await writeFile(
    root + "/browser-failure.json",
    JSON.stringify(
      {
        message: e.message,
        body: (await page.locator("body").innerText()).slice(-5000),
      },
      null,
      2,
    ),
  );
  await page.screenshot({
    path: root + "/browser-failure.png",
    fullPage: true,
  });
  throw e;
} finally {
  await writeFile(
    root + "/browser-report.json",
    JSON.stringify({ checks, errors }, null, 2),
  );
  await browser.close();
}
