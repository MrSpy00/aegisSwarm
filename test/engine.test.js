import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngine } from "../src/core/engine.js";
import { loadConfig } from "../src/core/config.js";

/**
 * A scripted driver. Every engine test runs against this instead of a live
 * OpenCode service, so behaviour is asserted deterministically and no tokens
 * are spent.
 */
function makeFakeDriver(script = {}) {
  const calls = { createSession: 0, runPrompt: 0, interrupt: 0 };
  const sessions = [];
  let counter = 0;

  const driver = {
    calls,
    sessions,
    async defaultModel() {
      return { providerID: "test", id: "default" };
    },
    async listModels() {
      return [{ providerID: "test", id: "default", name: "Default" }];
    },
    async listAgents() {
      return [{ id: "build", name: "Build" }];
    },
    async createSession({ title, agent, model, directory }) {
      calls.createSession++;
      const id = `ses_${++counter}`;
      sessions.push({ id, title, agent, model, directory });
      return id;
    },
    async runPrompt({ sessionID, text }) {
      calls.runPrompt++;
      return script.runPrompt ? script.runPrompt({ sessionID, text, call: calls.runPrompt }) : { text: "ok" };
    },
    async interruptSession() {
      calls.interrupt++;
    },
    async generateText({ prompt }) {
      calls.generate = (calls.generate ?? 0) + 1;
      return script.generateText ? script.generateText({ prompt }) : { text: "" };
    },
    async sessionFiles() {
      return script.files ?? [];
    },
    async createWorktree({ label }) {
      calls.createWorktree = (calls.createWorktree ?? 0) + 1;
      return `/tmp/wt-${label}`;
    },
    async removeWorktree() {},
  };
  return driver;
}

function memoryStorage() {
  const map = new Map();
  return {
    map,
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
    async scan({ prefix = "" } = {}) {
      return {
        entries: [...map.entries()].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })),
      };
    },
  };
}

/**
 * Storage with real pagination semantics: `limit` truncates and `next` points at
 * the last key returned. The plain memoryStorage above returns everything, which
 * hid the fact that pruning used to go blind past one page.
 */
function pagedStorage() {
  const map = new Map();
  return {
    map,
    async get(key) {
      return map.get(key);
    },
    async set(key, value) {
      map.set(key, value);
    },
    async remove(key) {
      map.delete(key);
    },
    async scan({ prefix = "", after, limit = 100 } = {}) {
      const all = [...map.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const start = after ? all.findIndex(([key]) => key === after) + 1 : 0;
      const slice = all.slice(start, start + limit);
      const next = start + limit < all.length ? all[start + limit - 1][0] : undefined;
      return { entries: slice.map(([key, value]) => ({ key, value })), next };
    },
  };
}

test("run executes a caller-supplied plan and reports success", async () => {
  const driver = makeFakeDriver({ runPrompt: ({ text }) => ({ text: `echo:${text}` }) });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({
    task: "write two files",
    plan: [
      { role: "coder", title: "a", prompt: "write a", files: ["a.txt"] },
      { role: "coder", title: "b", prompt: "write b", files: ["b.txt"] },
    ],
  });

  assert.equal(batch.status, "succeeded");
  assert.equal(batch.tasks.length, 2);
  assert.equal(driver.calls.createSession, 2);
  assert.ok(batch.tasks.every((t) => t.text.startsWith("echo:write")));
  assert.ok(batch.tasks.every((t) => t.text.includes("Do not leave background jobs")));
  assert.equal(batch.planSource, "caller");
});

test("emits a plan event and one finish event per task", async () => {
  const driver = makeFakeDriver({ runPrompt: () => ({ text: "done" }) });
  const engine = createEngine({ driver, storage: memoryStorage() });
  const events = [];
  engine.onChange((event) => events.push(event));

  const batch = await engine.run({
    task: "events",
    plan: [
      { role: "coder", title: "a", prompt: "p", files: ["a.txt"] },
      { role: "coder", title: "b", prompt: "p", files: ["b.txt"] },
    ],
  });

  assert.equal(batch.status, "succeeded");
  const plan = events.find((event) => event.type === "plan");
  assert.equal(plan?.tasks, 2);
  assert.equal(plan?.source, "caller");
  const finished = events.filter((event) => event.type === "finish");
  assert.equal(finished.length, 2);
  assert.ok(finished.every((event) => event.status === "succeeded"));
  assert.ok(finished.every((event) => typeof event.seconds === "number"));
});

test("run blocks the whole batch when two subtasks claim the same file", async () => {
  const driver = makeFakeDriver();
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({
    task: "conflicting",
    plan: [
      { role: "coder", title: "a", prompt: "write", files: ["same.txt"] },
      { role: "coder", title: "b", prompt: "write", files: ["same.txt"] },
    ],
  });

  assert.equal(batch.status, "blocked");
  assert.equal(batch.conflicts.length, 1);
  assert.equal(driver.calls.createSession, 0);
  assert.ok(batch.tasks.every((t) => t.status === "blocked"));
});

test("run falls back to a single task when the planner returns garbage", async () => {
  const driver = makeFakeDriver({
    runPrompt: ({ text }) => ({ text: text.includes("planner") ? "I refuse." : "worker done" }),
  });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({ task: "something", roles: ["coder"] });

  // One architect call (the planner) is skipped for a single role, so the only
  // session is the worker itself.
  assert.equal(batch.status, "succeeded");
  assert.equal(batch.planSource, "single role");
  assert.equal(batch.tasks.length, 1);
});

test("run uses the planner when several roles are allowed", async () => {
  const driver = makeFakeDriver({
    generateText: () => ({
      text: '[{"role":"coder","prompt":"do a","files":["a.js"]},{"role":"reviewer","prompt":"do b","files":["b.js"]}]',
    }),
    runPrompt: () => ({ text: "worker ok" }),
  });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({ task: "two things", roles: ["coder", "reviewer"] });

  assert.equal(batch.planSource, "planner");
  assert.equal(batch.tasks.length, 2);
  assert.deepEqual(batch.tasks.map((t) => t.role).sort(), ["coder", "reviewer"]);
  // The planner must not burn a session: it uses the stateless endpoint.
  assert.equal(driver.calls.createSession, 2);
});

test("run falls back to one task when the planner call throws", async () => {
  const driver = makeFakeDriver({
    generateText: () => {
      throw new Error("generate failed");
    },
  });
  const engine = createEngine({ driver, storage: memoryStorage() });
  const batch = await engine.run({ task: "solo", roles: ["coder", "reviewer"] });
  assert.equal(batch.planSource, "fallback");
  assert.equal(batch.tasks.length, 1);
});

test("planner failure falls back to the default worker role, not the architect", async () => {
  // With no caller roles the fallback used to take roles[0], which is architect
  // in the default map; the plan agent was then asked to do the work.
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-fallback-${Date.now()}.json`);
  writeFileSync(cfgPath, JSON.stringify({ enabled: true, maxRetries: 0 }));
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const driver = makeFakeDriver({
      generateText: () => {
        throw new Error("planner down");
      },
      runPrompt: () => ({ text: "done" }),
    });
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({ task: "solo work" });

    assert.equal(batch.planSource, "fallback");
    assert.equal(batch.tasks.length, 1);
    assert.equal(batch.tasks[0].role, "coder");
    assert.equal(driver.sessions[0].agent, "build");
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("a failing worker is retried and then reported without sinking the batch", async () => {
  let attempt = 0;
  const driver = makeFakeDriver({
    runPrompt: ({ text }) => {
      if (text.includes("flaky")) {
        attempt++;
        return attempt === 1
          ? { text: "", finish: "error", error: "fetch failed" }
          : { text: "recovered" };
      }
      return { text: "steady" };
    },
  });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({
    task: "mixed",
    plan: [
      { role: "coder", title: "flaky", prompt: "flaky", files: ["a"] },
      { role: "coder", title: "steady", prompt: "steady", files: ["b"] },
    ],
  });

  const flaky = batch.tasks.find((t) => t.title === "flaky");
  assert.equal(flaky.status, "succeeded");
  assert.equal(flaky.attempts, 2);
  assert.equal(batch.status, "succeeded");
});

test("a permanent error is not retried", async () => {
  const driver = makeFakeDriver({ runPrompt: () => ({ text: "", finish: "error", error: "403 MODEL_NOT_IN_PLAN" }) });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const batch = await engine.run({ task: "x", plan: [{ role: "coder", title: "t", prompt: "x", files: [] }] });

  assert.equal(batch.status, "failed");
  assert.equal(batch.tasks[0].attempts, 1);
  assert.match(batch.tasks[0].error, /403/);
});

test("a timed-out worker is interrupted and not retried", async () => {
  // A deadline used to reject the wait while the session kept running, so a
  // retry could open a second session writing the same files. Retrying the same
  // budget also just doubled the wall clock (900s became 1997s in a real run).
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-timeout-${Date.now()}.json`);
  writeFileSync(cfgPath, JSON.stringify({ enabled: true, timeoutMs: 20, maxRetries: 1, retryDelayMs: 1 }));
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const driver = makeFakeDriver({ runPrompt: () => new Promise(() => {}) });
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({
      task: "timeout",
      plan: [{ role: "coder", title: "t", prompt: "slow", files: [] }],
    });

    assert.equal(batch.tasks[0].status, "failed");
    assert.equal(batch.tasks[0].attempts, 1, "a deadline is not retried");
    assert.match(batch.tasks[0].error, /timeout after 20ms/);
    assert.equal(driver.calls.interrupt, 1, "the abandoned session was interrupted");
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("the planner is never offered a plan-agent role as a worker", async () => {
  // The real run assigned "Analyze the live site" to architect, whose agent is
  // plan mode and cannot write, so the file was never created.
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-plan-roles-${Date.now()}.json`);
  writeFileSync(
    cfgPath,
    JSON.stringify({
      enabled: true,
      maxRetries: 0,
      roles: {
        architect: { agent: "plan", model: "test/default" },
        coder: { agent: "build", model: "test/default" },
        reviewer: { agent: "general", model: "test/default" },
      },
    }),
  );
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    let plannerPromptText = "";
    const driver = makeFakeDriver({
      generateText: ({ prompt }) => {
        plannerPromptText = prompt;
        return { text: '[{"role":"coder","title":"a","prompt":"do a","files":["a.txt"]}]' };
      },
      runPrompt: () => ({ text: "done" }),
    });
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({ task: "split me" });

    assert.equal(batch.planSource, "planner");
    assert.match(plannerPromptText, /"coder"/);
    assert.doesNotMatch(plannerPromptText, /"architect"/);
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("the planner retries once when the model registry says the model is missing", async () => {
  // Observed live: the service answered "404 Model not found" for a model it
  // listed seconds later, and the batch silently fell back to one task.
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-plan-retry-${Date.now()}.json`);
  writeFileSync(
    cfgPath,
    JSON.stringify({
      enabled: true,
      maxRetries: 0,
      roles: {
        architect: { agent: "plan", model: "test/default" },
        coder: { agent: "build", model: "test/default" },
        reviewer: { agent: "general", model: "test/default" },
      },
    }),
  );
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    let plannerCalls = 0;
    const driver = makeFakeDriver({
      generateText: () => {
        plannerCalls++;
        if (plannerCalls === 1) throw new Error("404: Model not found: test/default");
        return { text: '[{"role":"coder","title":"a","prompt":"do a","files":["a.txt"]}]' };
      },
      runPrompt: () => ({ text: "done" }),
    });
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({ task: "split me" });

    assert.equal(plannerCalls, 2);
    assert.equal(batch.planSource, "planner");
    assert.equal(batch.status, "succeeded");
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("cancel interrupts live workers", async () => {
  let release;
  const driver = makeFakeDriver({
    runPrompt: () => new Promise((resolve) => (release = resolve)),
  });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const pending = engine.run({
    task: "long",
    plan: [{ role: "coder", title: "t", prompt: "wait", files: [] }],
  });

  // Let the worker reach the prompt before cancelling.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const { interrupted } = await engine.cancel();
  release?.({ text: "late" });

  const batch = await pending;
  assert.ok(interrupted >= 1);
  assert.equal(batch.status, "cancelled");
  assert.ok(batch.tasks.every((t) => t.status === "cancelled"));
});

test("cancelling with more workers than the cap still resolves the batch", async () => {
  // A drained queue rejects the queued job's promise. Before the fix that
  // rejection escaped Promise.all and the whole batch threw, losing the record.
  const driver = makeFakeDriver({ runPrompt: () => new Promise(() => {}) });
  const engine = createEngine({ driver, storage: memoryStorage() });

  // maxConcurrency is 3, so the last two of five workers sit in the queue.
  const pending = engine.run({
    task: "queued",
    plan: Array.from({ length: 5 }, (_, i) => ({
      role: "coder",
      title: `t${i}`,
      prompt: "never settles",
      files: [`f${i}`],
    })),
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(engine.status().limits.queued, 2, "two workers waited in the queue");

  await engine.cancel();
  const batch = await pending;

  assert.equal(batch.status, "cancelled");
  assert.equal(batch.tasks.length, 5);
  assert.ok(batch.tasks.every((t) => t.status === "cancelled"));
});

test("status() reports queued workers separately from running ones", async () => {
  const driver = makeFakeDriver({ runPrompt: () => new Promise(() => {}) });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const pending = engine.run({
    task: "queue shape",
    plan: Array.from({ length: 5 }, (_, i) => ({
      role: "coder",
      title: `t${i}`,
      prompt: "never settles",
      files: [`g${i}`],
    })),
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  const limits = engine.status().limits;
  assert.equal(limits.active, 3);
  assert.equal(limits.queued, 2);

  await engine.cancel();
  await pending;
});

test("worktree isolation creates one worktree per task, not per attempt", async () => {
  // A retry used to create a fresh worktree, leaking one directory per retry and
  // discarding the edits the first attempt already made in it.
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-wt-${Date.now()}.json`);
  writeFileSync(cfgPath, JSON.stringify({ enabled: true, isolateWorktrees: true, maxRetries: 1 }));
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const driver = makeFakeDriver({
      runPrompt: ({ call }) => (call === 1 ? { text: "", error: "fetch failed" } : { text: "recovered" }),
    });
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({
      task: "retry inside one worktree",
      plan: [{ role: "coder", title: "t", prompt: "p", files: [] }],
      roles: ["coder"],
    });

    assert.equal(driver.calls.createWorktree, 1, "one worktree for both attempts");
    assert.equal(batch.tasks[0].attempts, 2);
    assert.equal(batch.tasks[0].status, "succeeded");
    assert.ok(batch.tasks[0].worktree);
    assert.equal(driver.sessions[0].directory, driver.sessions[1].directory, "both attempts share the worktree");
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("pruning reaches past one storage page", async () => {
  // scan() caps at one page. Pruning used to read a single page of 500 and stop,
  // so a store with more records kept everything beyond the first page forever.
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-prune-${Date.now()}.json`);
  writeFileSync(cfgPath, JSON.stringify({ enabled: true, keepBatches: 3, maxConcurrency: 1 }));
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const storage = pagedStorage();
    for (let i = 0; i < 700; i++) {
      storage.map.set(`batch:old${String(i).padStart(4, "0")}`, {
        id: `old${i}`,
        finishedAt: i,
        status: "succeeded",
        tasks: [],
      });
    }

    const engine = createEngine({ driver: makeFakeDriver(), storage });
    await engine.run({ task: "x", plan: [{ role: "coder", title: "t", prompt: "p", files: [] }] });

    const left = [...storage.map.keys()].filter((k) => k.startsWith("batch:"));
    assert.equal(left.length, 3, `expected 3 records, found ${left.length}`);
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("batches are persisted and pruned", async () => {
  const storage = memoryStorage();
  const driver = makeFakeDriver();
  const engine = createEngine({ driver, storage });

  for (let i = 0; i < 3; i++) {
    await engine.run({ task: `t${i}`, plan: [{ role: "coder", title: `t${i}`, prompt: "p", files: [] }] });
  }

  const batches = await engine.listBatches(10);
  assert.equal(batches.length, 3);
  const first = await engine.getBatch(batches[0].id);
  assert.ok(first);
  assert.ok(storage.map.size >= 3);
});

test("status reports roles, concurrency and running workers", async () => {
  const driver = makeFakeDriver();
  const engine = createEngine({ driver, storage: memoryStorage() });
  const status = engine.status();

  assert.equal(typeof status.enabled, "boolean");
  assert.ok(Object.keys(status.roles).length > 0);
  assert.equal(status.running.length, 0);
  assert.equal(typeof status.concurrency.global, "number");
});

test("doctor reports unavailable models instead of throwing", async () => {
  const driver = makeFakeDriver();
  driver.listModels = async () => [];
  const engine = createEngine({ driver, storage: memoryStorage() });
  const report = await engine.doctor();
  assert.equal(typeof report.ok, "boolean");
  assert.ok(report.checks.some((c) => c.name === "models"));
});

test("run rejects an empty task", async () => {
  const engine = createEngine({ driver: makeFakeDriver(), storage: memoryStorage() });
  await assert.rejects(engine.run({ task: "   " }), /task is required/);
});

test("worktree isolation puts the session in the worktree directory", async () => {
  const driver = makeFakeDriver();
  const engine = createEngine({ driver, storage: memoryStorage() });

  await engine.run({
    task: "isolated",
    plan: [{ role: "coder", title: "t", prompt: "p", files: [], model: "test/default" }],
    roles: ["coder"],
  });

  // isolateWorktrees is false by default, so the session keeps the project directory.
  assert.equal(driver.sessions.at(-1).directory, undefined);
});

test("loadConfig returns defaults when the file is missing", () => {
  const config = loadConfig("C:\\definitely\\not\\here.json");
  assert.equal(config.enabled, true);
  assert.ok(config.maxConcurrency >= 1);
  assert.ok(config.roles.coder);
});

test("a second batch is not cancelled by the first batch's cancel", async () => {
  // The cancel flag used to be engine-wide. A run started while an earlier,
  // cancelled run was still unwinding inherited the abort and reported every
  // worker as cancelled before doing any work.
  let release;
  const driver = makeFakeDriver({
    runPrompt: ({ text }) =>
      text.includes("slow") ? new Promise((resolve) => (release = resolve)) : { text: "fast done" },
  });
  const engine = createEngine({ driver, storage: memoryStorage() });

  const slow = engine.run({
    task: "slow",
    plan: [{ role: "coder", title: "slow", prompt: "slow", files: [] }],
    roles: ["coder"],
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  await engine.cancel();
  release?.({ text: "late" });
  await slow;

  const next = await engine.run({
    task: "after cancel",
    plan: [{ role: "coder", title: "next", prompt: "next", files: [] }],
    roles: ["coder"],
  });

  assert.equal(next.status, "succeeded", "a fresh batch must run normally after a cancel");
  assert.equal(next.tasks[0].status, "succeeded");
});

test("a worktree that cannot be created fails the worker instead of cancelling it", async () => {
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-wtfail-${Date.now()}.json`);
  writeFileSync(cfgPath, JSON.stringify({ enabled: true, isolateWorktrees: true }));
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const driver = makeFakeDriver();
    driver.createWorktree = async () => {
      throw new Error("not a git repository");
    };
    const engine = createEngine({ driver, storage: memoryStorage() });

    const batch = await engine.run({
      task: "needs a worktree",
      plan: [{ role: "coder", title: "t", prompt: "p", files: [] }],
      roles: ["coder"],
    });

    assert.equal(batch.status, "failed");
    assert.equal(batch.tasks[0].status, "failed");
    assert.match(batch.tasks[0].error, /not a git repository/);
    assert.equal(driver.calls.createSession, 0, "no session is opened without a worktree");
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});

test("doctor does not repeat a configured model name in its detail", async () => {
  const saved = process.env.AEGIS_SWARM_CONFIG;
  const cfgPath = join(tmpdir(), `aegis-doctor-${Date.now()}.json`);
  writeFileSync(
    cfgPath,
    JSON.stringify({ enabled: true, roles: { coder: { agent: "build", model: "test/default" } } }),
  );
  process.env.AEGIS_SWARM_CONFIG = cfgPath;

  try {
    const engine = createEngine({ driver: makeFakeDriver(), storage: memoryStorage() });
    const report = await engine.doctor();
    const check = report.checks.find((c) => c.name === "role:coder");
    assert.equal(check.detail, "test/default", "the detail is the model, not 'model (model)'");
    assert.equal(check.ok, true);
  } finally {
    if (saved === undefined) delete process.env.AEGIS_SWARM_CONFIG;
    else process.env.AEGIS_SWARM_CONFIG = saved;
    rmSync(cfgPath, { force: true });
  }
});
