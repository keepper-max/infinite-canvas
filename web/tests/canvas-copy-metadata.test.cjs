const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const exportsObject = {};
const source = fs.readFileSync(require.resolve("../src/lib/canvas/canvas-copy-metadata.ts"), "utf8");
vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports: exportsObject });
const copy = exportsObject.copyCanvasNodeMetadata;

test("copying an in-flight node clears its task ownership and status without mutating the source", () => {
    const original = { status: "loading", videoTaskId: "old-job", videoTaskProvider: "managed", generationJobId: "old-job", jobProgress: 20, jobStatusMessage: "generating", errorDetails: "old", prompt: "keep prompt", model: "keep model", references: ["asset"] };
    const result = copy(original);
    assert.equal(result.status, "idle");
    for (const key of ["videoTaskId", "videoTaskProvider", "generationJobId", "jobProgress", "jobStatusMessage", "errorDetails"]) assert.ok(!(key in result));
    assert.equal(result.prompt, original.prompt);
    assert.equal(result.references, original.references);
    assert.equal(original.status, "loading");
    assert.equal(original.videoTaskId, "old-job");
});

test("completed assets and parameters remain available in the copy", () => {
    const result = copy({ status: "error", videoTaskId: "old-job", assetVersionId: "saved-version", storageKey: "saved-video", seconds: "8", errorDetails: "stale" });
    assert.equal(result.status, "success");
    assert.equal(result.assetVersionId, "saved-version");
    assert.equal(result.storageKey, "saved-video");
    assert.equal(result.seconds, "8");
});

test("batch outputs keep completed content while empty children lose their running state", () => {
    const result = copy({ status: "loading", images: [{ id: "one", status: "success", content: "existing", generationJobId: "old" }, { id: "two", status: "loading", content: "", errorDetails: "stale" }], texts: [{ id: "text", status: "loading", content: "" }] });
    assert.equal(result.images[0].content, "existing");
    assert.equal(result.images[0].generationJobId, undefined);
    assert.equal(result.images[1].status, "idle");
    assert.equal(result.texts[0].status, "idle");
    assert.equal(copy(undefined), undefined);
});

test("both duplicate and paste routes detach task metadata", () => {
    const page = fs.readFileSync(require.resolve("../src/pages/canvas/project.tsx"), "utf8");
    assert.match(page, /metadata: copyCanvasNodeMetadata\(source.metadata\)/);
    assert.match(page.slice(page.indexOf("const pasteCopiedNodes")), /metadata: copyCanvasNodeMetadata\(node.metadata\)/);
});

test("video result nodes receive their task events and fail without changing unrelated nodes", () => {
    const exports = {};
    vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve("../src/lib/canvas/canvas-job-state.ts"), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText, { exports });
    const origin = { id: "origin", type: "video", metadata: { content: "previous-video" } };
    const target = { id: "result", type: "video", metadata: { videoTaskProvider: "managed", videoTaskId: "job", status: "loading", prompt: "keep" } };
    const other = { id: "other", type: "video", metadata: { videoTaskProvider: "managed", videoTaskId: "different" } };
    const event = { nodeId: "origin", jobId: "job" };
    assert.equal(exports.matchesCanvasJob(origin, event), true);
    assert.equal(exports.matchesCanvasJob(target, event), true);
    assert.equal(exports.matchesCanvasJob(other, event), false);
    const result = exports.failVideoResult([origin, target, other], "result", "request too large");
    assert.equal(result[0], origin);
    assert.equal(result[2], other);
    assert.equal(result[1].metadata.status, "error");
    assert.equal(result[1].metadata.errorDetails, "request too large");
    assert.equal(result[1].metadata.prompt, "keep");
    assert.equal(target.metadata.status, "loading");
});
