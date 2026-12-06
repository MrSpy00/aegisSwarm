import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractJsonArray,
  normalizeTask,
  normalizePath,
  findFileConflicts,
  parsePlan,
  fallbackPlan,
  plannerPrompt,
} from "../src/core/plan.js";

test("extractJsonArray finds a bare array", () => {
  assert.deepEqual(extractJsonArray('[{"a":1}]'), [{ a: 1 }]);
});

test("extractJsonArray unwraps code fences", () => {
  const reply = 'Here is the plan:\n```json\n[{"prompt":"do it"}]\n```\nDone.';
  assert.deepEqual(extractJsonArray(reply), [{ prompt: "do it" }]);
});

test("extractJsonArray ignores brackets inside strings", () => {
  const reply = '[{"prompt":"use array[i] and ] carefully"}]';
  assert.deepEqual(extractJsonArray(reply), [{ prompt: "use array[i] and ] carefully" }]);
});

test("extractJsonArray rejects unparseable input", () => {
  assert.equal(extractJsonArray("no json here"), null);
  assert.equal(extractJsonArray("[{bad}]"), null);
  assert.equal(extractJsonArray(null), null);
});

test("normalizeTask fills defaults and rejects empty prompts", () => {
  const task = normalizeTask({ role: "coder", prompt: "  write a.js  " }, 0, ["coder", "reviewer"], "coder");
  assert.equal(task.role, "coder");
  assert.equal(task.prompt, "write a.js");
  assert.equal(task.title, "task 1");
  assert.deepEqual(task.files, []);

  assert.equal(normalizeTask({ prompt: "" }, 0, ["coder"], "coder"), null);
  assert.equal(normalizeTask({}, 0, ["coder"], "coder"), null);
  assert.equal(normalizeTask(null, 0, ["coder"], "coder"), null);
});

test("normalizeTask replaces an unknown role with the fallback", () => {
  const task = normalizeTask({ role: "hacker", prompt: "x" }, 2, ["coder", "reviewer"], "reviewer");
  assert.equal(task.role, "reviewer");
  assert.equal(task.title, "task 3");
});

test("normalizeTask deduplicates and normalizes file paths", () => {
  const task = normalizeTask(
    { role: "coder", prompt: "x", files: ["./src\\a.js", "src/a.js", "b.js", "", 42] },
    0,
    ["coder"],
    "coder",
  );
  assert.deepEqual(task.files, ["src/a.js", "b.js"]);
});

test("normalizePath is separator and prefix stable", () => {
  assert.equal(normalizePath(".\\src\\a.js"), "src/a.js");
  assert.equal(normalizePath("src//a.js"), "src/a.js");
  assert.equal(normalizePath("src/a.js"), "src/a.js");
});

test("findFileConflicts reports an exact duplicate", () => {
  const conflicts = findFileConflicts([
    { title: "a", files: ["src/x.js"] },
    { title: "b", files: ["src/x.js"] },
  ]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].file, "src/x.js");
  assert.deepEqual(conflicts[0].tasks.sort(), ["a", "b"]);
});

test("findFileConflicts reports a directory that contains another task's file", () => {
  const conflicts = findFileConflicts([
    { title: "a", files: ["src"] },
    { title: "b", files: ["src/app.js"] },
  ]);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].file, "src");
  assert.equal(conflicts[0].overlapsWith, "src/app.js");
});

test("findFileConflicts is silent when ownership is disjoint", () => {
  assert.deepEqual(
    findFileConflicts([
      { title: "a", files: ["src/a.js"] },
      { title: "b", files: ["src/b.js"] },
    ]),
    [],
  );
});

test("findFileConflicts does not treat a sibling prefix as nested", () => {
  assert.deepEqual(
    findFileConflicts([
      { title: "a", files: ["src/lib"] },
      { title: "b", files: ["src/library.js"] },
    ]),
    [],
  );
});

test("parsePlan validates and caps the number of tasks", () => {
  const items = Array.from({ length: 12 }, (_, i) => ({ role: "coder", prompt: `p${i}`, files: [`f${i}.js`] }));
  const plan = parsePlan(JSON.stringify(items), { roles: ["coder"], maxTasks: 5, enforceFileOwnership: true });
  assert.equal(plan.tasks.length, 5);
  assert.deepEqual(plan.conflicts, []);
});

test("parsePlan reports a reason when nothing usable came back", () => {
  const plan = parsePlan("I cannot help with that.", { roles: ["coder"], maxTasks: 5, enforceFileOwnership: true });
  assert.equal(plan.tasks.length, 0);
  assert.match(plan.reason, /no JSON array/);

  const empty = parsePlan("[]", { roles: ["coder"], maxTasks: 5, enforceFileOwnership: true });
  assert.equal(empty.tasks.length, 0);
  assert.match(empty.reason, /no usable subtask/);
});

test("parsePlan skips enforcement when disabled", () => {
  const plan = parsePlan(
    JSON.stringify([{ prompt: "a", files: ["x"] }, { prompt: "b", files: ["x"] }]),
    { roles: ["coder"], maxTasks: 5, enforceFileOwnership: false },
  );
  assert.equal(plan.tasks.length, 2);
  assert.deepEqual(plan.conflicts, []);
});

test("fallbackPlan produces one usable task", () => {
  const plan = fallbackPlan({ task: "do the thing", role: "coder" });
  assert.equal(plan.length, 1);
  assert.equal(plan[0].prompt, "do the thing");
  assert.equal(plan[0].role, "coder");
});

test("plannerPrompt lists every allowed role and the task", () => {
  const prompt = plannerPrompt({
    task: "TASK-BODY",
    roles: ["coder", "reviewer"],
    maxTasks: 7,
    enforceFileOwnership: true,
  });
  assert.match(prompt, /"coder", "reviewer"/);
  assert.match(prompt, /1 and 7 subtasks/);
  assert.match(prompt, /TASK-BODY/);
  assert.match(prompt, /No file may appear in two subtasks/);
});
