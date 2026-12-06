import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, configError, validate, merge, resolveRole, normalizeRole, DEFAULTS } from "../src/core/config.js";

function withConfigFile(contents, fn) {
  const dir = join(tmpdir(), `aegis-cfg-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "aegisSwarm.json");
  if (contents !== undefined) writeFileSync(path, contents);
  try {
    return fn(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("loadConfig returns defaults when the file is missing", () => {
  const config = loadConfig(join(tmpdir(), "definitely-not-here-aegis.json"));
  assert.equal(config.enabled, true);
  assert.equal(config.maxConcurrency, DEFAULTS.maxConcurrency);
  assert.ok(config.roles.coder);
  assert.equal(configError(), null, "a missing file is not an error");
});

test("loadConfig reports a malformed file and falls back", () => {
  withConfigFile("{ not json", (path) => {
    const config = loadConfig(path);
    assert.equal(config.enabled, true);
    assert.equal(config.maxConcurrency, DEFAULTS.maxConcurrency);
    assert.match(configError(), /aegisSwarm\.json/);
  });
});

test("loadConfig reports a non-object payload", () => {
  withConfigFile("[1,2,3]", (path) => {
    loadConfig(path);
    assert.match(configError(), /does not contain a JSON object/);
  });
});

test("loadConfig merges a partial file over the defaults", () => {
  withConfigFile(JSON.stringify({ maxConcurrency: 7 }), (path) => {
    const config = loadConfig(path);
    assert.equal(config.maxConcurrency, 7);
    assert.equal(config.timeoutMs, DEFAULTS.timeoutMs, "untouched keys keep their default");
    assert.ok(config.roles.coder, "roles survive a partial override");
  });
});

test("validate clamps numbers into range instead of throwing", () => {
  const config = validate({
    ...DEFAULTS,
    maxConcurrency: 9999,
    timeoutMs: -1,
    maxRetries: 99,
    retryDelayMs: 0,
    maxTasks: "abc",
    keepBatches: 1e9,
  });
  assert.equal(config.maxConcurrency, 64);
  assert.equal(config.timeoutMs, DEFAULTS.timeoutMs, "negative timeout reverts to default");
  assert.equal(config.maxRetries, 10);
  assert.equal(config.retryDelayMs, DEFAULTS.retryDelayMs, "zero reverts to default");
  assert.equal(config.maxTasks, DEFAULTS.maxTasks, "NaN reverts to default");
  assert.equal(config.keepBatches, 1000);
});

test("validate keeps only usable provider caps", () => {
  const config = validate({
    ...DEFAULTS,
    providerConcurrency: { good: 2, bad: 0, worse: "x", alsoBad: -3 },
  });
  assert.deepEqual(config.providerConcurrency, { good: 2 });
});

test("validate restores the default roles when every role is dropped", () => {
  const config = validate({ ...DEFAULTS, roles: { broken: "not an object" } });
  assert.ok(config.roles.coder, "a role that is not an object cannot remove the defaults");
  assert.equal(config.roles.broken, undefined);
});

test("validate falls back to the first role when defaultPlan names nothing real", () => {
  const config = validate({ ...DEFAULTS, roles: { solo: { agent: "build" } }, defaultPlan: ["ghost"] });
  assert.deepEqual(config.defaultPlan, ["solo"]);
});

test("validate keeps only defaultPlan entries that exist", () => {
  const config = validate({ ...DEFAULTS, defaultPlan: ["coder", "ghost", "reviewer"] });
  assert.deepEqual(config.defaultPlan, ["coder", "reviewer"]);
});

test("validate coerces the two booleans safely", () => {
  assert.equal(validate({ ...DEFAULTS, enabled: "yes" }).enabled, true, "only false disables");
  assert.equal(validate({ ...DEFAULTS, enabled: false }).enabled, false);
  assert.equal(validate({ ...DEFAULTS, isolateWorktrees: "true" }).isolateWorktrees, false, "only true enables");
  assert.equal(validate({ ...DEFAULTS, isolateWorktrees: true }).isolateWorktrees, true);
  assert.equal(validate({ ...DEFAULTS, enforceFileOwnership: "no" }).enforceFileOwnership, true, "only false disables");
});

test("merge ignores prototype-polluting keys", () => {
  const merged = merge({ a: 1 }, JSON.parse('{"__proto__":{"polluted":true},"b":2}'));
  assert.equal(merged.b, 2);
  assert.equal({}.polluted, undefined);
});

test("merge replaces arrays and scalars wholesale", () => {
  const merged = merge({ list: [1, 2, 3], nested: { a: 1, b: 2 } }, { list: [9], nested: { b: 3 } });
  assert.deepEqual(merged.list, [9]);
  assert.deepEqual(merged.nested, { a: 1, b: 3 });
});

test("resolveRole applies the top-level fallbacks", () => {
  const config = validate({
    ...DEFAULTS,
    timeoutMs: 5000,
    maxRetries: 3,
    retryDelayMs: 100,
    isolateWorktrees: true,
    roles: { coder: { agent: "build" } },
  });
  const role = resolveRole(config, "coder");
  assert.equal(role.timeoutMs, 5000);
  assert.equal(role.maxRetries, 3);
  assert.equal(role.retryDelayMs, 100);
  assert.equal(role.isolateWorktree, true);
  assert.equal(resolveRole(config, "nope"), undefined);
});

test("a role value overrides the top-level one", () => {
  const config = validate({
    ...DEFAULTS,
    timeoutMs: 5000,
    isolateWorktrees: true,
    roles: { tester: { agent: "general", timeoutMs: 50, isolateWorktree: false } },
  });
  const role = resolveRole(config, "tester");
  assert.equal(role.timeoutMs, 50);
  assert.equal(role.isolateWorktree, false);
});

test("normalizeRole drops unknown fields", () => {
  const role = normalizeRole("x", { agent: "build", nonsense: true, permissions: ["edit"] });
  assert.equal(role.agent, "build");
  assert.equal(role.name, "x");
  assert.equal(role.nonsense, undefined);
  assert.equal(role.permissions, undefined, "permissions are not part of the session contract");
});
