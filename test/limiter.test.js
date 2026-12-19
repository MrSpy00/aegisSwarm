import { test } from "node:test";
import assert from "node:assert/strict";
import { makeLimiter, withDeadline, parseModel, formatModel, isRetryable, delay } from "../src/core/limiter.js";

test("parseModel handles provider/model and variants", () => {
  assert.deepEqual(parseModel("commandcode/deepseek/deepseek-v4.1-flash"), {
    providerID: "commandcode",
    id: "deepseek/deepseek-v4.1-flash",
  });
  assert.deepEqual(parseModel("opencode/mimo#fast"), { providerID: "opencode", id: "mimo", variant: "fast" });
  assert.equal(parseModel("no-slash"), undefined);
  assert.equal(parseModel(""), undefined);
  assert.equal(parseModel(null), undefined);
  assert.equal(parseModel("provider/"), undefined);
});

test("formatModel round-trips parseModel", () => {
  assert.equal(formatModel(parseModel("a/b")), "a/b");
  assert.equal(formatModel({ providerID: "a", id: "b" }), "a/b");
  assert.equal(formatModel({}), null);
});

test("limiter respects the global cap", async () => {
  const limit = makeLimiter(2, {});
  let live = 0;
  let peak = 0;
  await Promise.all(
    Array.from({ length: 10 }, () =>
      limit({ providerID: "p" }, async () => {
        live++;
        peak = Math.max(peak, live);
        await delay(5);
        live--;
      }),
    ),
  );
  assert.equal(peak, 2);
});

test("limiter honours per-provider caps without stalling other providers", async () => {
  const limit = makeLimiter(4, { slow: 1 });
  let slowLive = 0;
  let slowPeak = 0;
  const order = [];

  const slowJob = (name) =>
    limit({ providerID: "slow" }, async () => {
      slowLive++;
      slowPeak = Math.max(slowPeak, slowLive);
      await delay(20);
      slowLive--;
      order.push(name);
    });

  const fastJob = (name) =>
    limit({ providerID: "fast" }, async () => {
      await delay(1);
      order.push(name);
    });

  // The first slow job must not block the fast provider behind it in the queue.
  await Promise.all([slowJob("s1"), slowJob("s2"), fastJob("f1"), fastJob("f2")]);

  assert.equal(slowPeak, 1);
  assert.ok(order.indexOf("f1") < order.indexOf("s2"), "fast job ran before the queued slow job");
});

test("limiter drain rejects queued jobs", async () => {
  const limit = makeLimiter(1, {});
  let release;
  const running = limit({ providerID: "p" }, () => new Promise((resolve) => (release = resolve)));
  const queued = limit({ providerID: "p" }, async () => "never");

  assert.equal(limit.drain(), 1);
  await assert.rejects(queued, /drained/);
  release();
  await running;
});

test("limiter stats report active and queued", async () => {
  const limit = makeLimiter(1, {});
  let release;
  const first = limit({ providerID: "p" }, () => new Promise((resolve) => (release = resolve)));
  const second = limit({ providerID: "p" }, async () => 2);

  const stats = limit.stats();
  assert.equal(stats.active, 1);
  assert.equal(stats.queued, 1);

  release();
  await Promise.all([first, second]);
  assert.equal(limit.stats().active, 0);
  assert.equal(limit.stats().queued, 0);
});

test("withDeadline rejects a slow promise and keeps a fast one", async () => {
  await assert.rejects(withDeadline(delay(100).then(() => "late"), 10, "x"), /timeout after 10ms: x/);
  assert.equal(await withDeadline(delay(1).then(() => "ok"), 1000, "y"), "ok");
});

test("withDeadline honours an abort signal", async () => {
  const controller = new AbortController();
  const pending = withDeadline(delay(500).then(() => "never"), 5000, "z", controller.signal);
  controller.abort();
  await assert.rejects(pending, /aborted: z/);
});

test("isRetryable separates transient from permanent failures", () => {
  // A wall-clock deadline is a task-size verdict: retrying the same budget only
  // doubles the wait (a real 900s timeout became 1997s with one retry).
  assert.equal(isRetryable("timeout after 1000ms: x"), false);
  assert.equal(isRetryable("timed out waiting for upstream"), true);
  assert.equal(isRetryable("fetch failed"), true);
  assert.equal(isRetryable("429 Too Many Requests"), true);
  assert.equal(isRetryable("503 Service Unavailable"), true);

  assert.equal(isRetryable("401 Unauthorized"), false);
  assert.equal(isRetryable("403 MODEL_NOT_IN_PLAN"), false);
  assert.equal(isRetryable("402 payment required"), false);
  assert.equal(isRetryable("invalid api key"), false);
  assert.equal(isRetryable(""), false);
});

test("delay resolves early when aborted", async () => {
  const controller = new AbortController();
  const started = Date.now();
  const pending = delay(5000, controller.signal);
  controller.abort();
  await pending;
  assert.ok(Date.now() - started < 1000);
});

test("delay returns immediately for an already aborted signal", async () => {
  // Before the fix the listener was added after the abort had already fired, so
  // a cancel during a retry backoff still waited the full delay.
  const controller = new AbortController();
  controller.abort();
  const started = Date.now();
  await delay(30_000, controller.signal);
  assert.ok(Date.now() - started < 100, `waited ${Date.now() - started}ms`);
});
