import { test } from "node:test";
import assert from "node:assert/strict";
import { assistantText, diffFiles, renderBatch } from "../src/core/report.js";

test("assistantText returns the last assistant message", () => {
  const messages = [
    { type: "user", content: [{ type: "text", text: "hi" }] },
    { type: "assistant", content: [{ type: "text", text: "done" }] },
  ];
  assert.deepEqual(assistantText(messages), { text: "done", finish: null });
});

test("assistantText honours the since boundary", () => {
  // The id `prompt` returns belongs to the user message, so the reply must be
  // searched after it. Before the fix the id was used as the target and the
  // lookup always missed.
  const messages = [
    { id: "m1", type: "assistant", content: [{ type: "text", text: "stale" }] },
    { id: "m2", type: "user", content: [{ type: "text", text: "go" }] },
    { id: "m3", type: "assistant", content: [{ type: "text", text: "fresh" }] },
  ];
  assert.deepEqual(assistantText(messages, "m2"), { text: "fresh", finish: null });
});

test("assistantText tolerates an unknown boundary", () => {
  const messages = [
    { type: "user", content: [{ type: "text", text: "go" }] },
    { type: "assistant", content: [{ type: "text", text: "fresh" }] },
  ];
  assert.deepEqual(assistantText(messages, "does-not-exist"), { text: "fresh", finish: null });
});

test("assistantText returns empty when nothing follows the boundary", () => {
  const messages = [
    { id: "m1", type: "user" },
    { id: "m2", type: "assistant", content: [{ type: "text", text: "last" }] },
  ];
  assert.deepEqual(assistantText(messages, "m2"), { text: "", finish: null });
});

test("assistantText surfaces an error reply in both shapes", () => {
  assert.deepEqual(assistantText([{ type: "assistant", finish: "error", error: { message: "boom" } }]), {
    text: "",
    finish: "error",
    error: "boom",
  });
  assert.deepEqual(
    assistantText([{ type: "assistant", error: "bad" }]),
    { text: "", finish: "error", error: "bad" },
  );
});

test("assistantText reads role/parts shapes and the data wrapper", () => {
  assert.deepEqual(
    assistantText({ data: [{ role: "assistant", parts: [{ text: "x" }] }] }),
    { text: "x", finish: null },
  );
  assert.deepEqual(assistantText([]), { text: "", finish: null });
  assert.deepEqual(assistantText(null), { text: "", finish: null });
});

test("assistantText joins multiple text parts with a newline", () => {
  const messages = [
    { type: "assistant", content: [{ type: "text", text: "one" }, { type: "text", text: "two" }] },
  ];
  assert.equal(assistantText(messages).text, "one\ntwo");
});

test("assistantText skips a tool-call-only message", () => {
  // A model that makes a tool call and produces no text is not an answer.
  const messages = [
    { type: "assistant", content: [{ type: "tool-call", name: "read" }] },
    { type: "assistant", content: [{ type: "text", text: "the answer" }] },
  ];
  assert.equal(assistantText(messages).text, "the answer");
});

test("diffFiles reads both the array and the data wrapper", () => {
  assert.deepEqual(diffFiles([{ file: "a.js" }, { file: "b.js" }]), ["a.js", "b.js"]);
  assert.deepEqual(diffFiles({ data: [{ file: "c.js" }, {}] }), ["c.js"]);
  assert.deepEqual(diffFiles(null), []);
});

test("renderBatch reports a cancelled worker without calling it failed", () => {
  const batch = {
    id: "b1",
    status: "cancelled",
    startedAt: 0,
    finishedAt: 1000,
    planSource: "caller",
    tasks: [{ role: "coder", title: "t", status: "cancelled", attempts: 1, error: "cancelled" }],
  };
  const text = renderBatch(batch);
  assert.match(text, /1 cancelled/);
  assert.match(text, /CANCELLED: interrupted before this worker finished/);
  assert.doesNotMatch(text, /FAILED/);
});

test("renderBatch lists conflicting files when a batch is blocked", () => {
  const batch = {
    id: "b2",
    status: "blocked",
    startedAt: 0,
    finishedAt: 0,
    conflicts: [{ file: "src", overlapsWith: "src/app.js", tasks: ["a", "b"] }],
    tasks: [
      { role: "coder", title: "a", status: "blocked", attempts: 0 },
      { role: "coder", title: "b", status: "blocked", attempts: 0 },
    ],
  };
  const text = renderBatch(batch);
  assert.match(text, /BLOCKED: file ownership overlaps/);
  assert.match(text, /src vs src\/app\.js/);
  assert.match(text, /enforceFileOwnership:false/);
});

test("renderBatch truncates a long worker reply", () => {
  const batch = {
    id: "b3",
    status: "succeeded",
    startedAt: 0,
    finishedAt: 1000,
    tasks: [{ role: "coder", title: "t", status: "succeeded", attempts: 1, text: "x".repeat(200) }],
  };
  const text = renderBatch(batch, { maxCharsPerWorker: 50 });
  assert.match(text, /truncated \(200 chars total\)/);
});
