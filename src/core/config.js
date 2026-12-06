/**
 * Configuration loading, validation and defaults.
 *
 * Precedence, lowest to highest:
 *   DEFAULTS -> config file -> environment overrides -> call-time arguments
 *
 * The config file is re-read on every access so edits apply without restarting
 * OpenCode. A malformed file never throws at import time; it degrades to the
 * defaults and reports the problem through `configError()`.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const CONFIG_ENV = "AEGIS_SWARM_CONFIG";

export const DEFAULTS = Object.freeze({
  enabled: true,
  /** Hard ceiling on concurrently running workers, across all roles. */
  maxConcurrency: 3,
  /** Per-worker wall clock limit in ms. */
  timeoutMs: 15 * 60 * 1000,
  /** Extra attempts after the first failure, per worker. */
  maxRetries: 1,
  /** Base delay for the retry backoff in ms (doubles each attempt). */
  retryDelayMs: 2000,
  /** Give every worker its own git worktree so parallel edits cannot collide. */
  isolateWorktrees: false,
  /** Provider name -> max concurrent workers for that provider. */
  providerConcurrency: {},
  /** Maximum number of subtasks a single batch may contain. */
  maxTasks: 8,
  /** How many finished batches are kept in storage before the oldest is pruned. */
  keepBatches: 25,
  roles: {
    architect: { agent: "plan", model: null },
    coder: { agent: "build", model: null },
    reviewer: { agent: "general", model: null },
    tester: { agent: "general", model: null },
  },
  defaultPlan: ["coder"],
  /** Require subtasks to declare disjoint `files` arrays before running. */
  enforceFileOwnership: true,
});

/** Roles resolved with default fields filled in. */
export function normalizeRole(name, raw = {}) {
  return {
    name,
    agent: raw.agent ?? "build",
    model: raw.model ?? null,
    timeoutMs: raw.timeoutMs ?? undefined,
    maxRetries: raw.maxRetries ?? undefined,
    retryDelayMs: raw.retryDelayMs ?? undefined,
    isolateWorktree: raw.isolateWorktree ?? undefined,
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Deep merge where arrays and scalars replace wholesale. */
export function merge(base, over) {
  const out = { ...base };
  for (const [key, value] of Object.entries(over ?? {})) {
    if (key === "__proto__" || key === "constructor" || key === "prototype") continue;
    out[key] = isPlainObject(value) && isPlainObject(base?.[key]) ? merge(base[key], value) : value;
  }
  return out;
}

export function configPath() {
  const explicit = process.env[CONFIG_ENV];
  if (explicit) return explicit;
  return join(homedir(), ".config", "opencode", "aegisSwarm.json");
}

let lastError = null;

/** Load and merge the configuration. Never throws. */
export function loadConfig(path = configPath()) {
  let file = {};
  lastError = null;
  try {
    file = JSON.parse(readFileSync(path, "utf8"));
    if (!isPlainObject(file)) {
      lastError = `${path} does not contain a JSON object`;
      file = {};
    }
  } catch (error) {
    // A missing file is the normal case, not an error worth surfacing.
    if (error?.code !== "ENOENT") lastError = `${path}: ${error?.message ?? error}`;
  }

  const merged = merge(DEFAULTS, file);
  return validate(merged, file);
}

/** The message from the most recent failed config read, if any. */
export function configError() {
  return lastError;
}

/** Coerce and clamp values, dropping anything unusable instead of failing hard. */
export function validate(config, raw = {}) {
  const positiveInt = (value, fallback, max = 1000) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.min(Math.floor(n), max);
  };

  const out = {
    ...config,
    enabled: config.enabled !== false,
    maxConcurrency: positiveInt(config.maxConcurrency, DEFAULTS.maxConcurrency, 64),
    timeoutMs: positiveInt(config.timeoutMs, DEFAULTS.timeoutMs, 24 * 60 * 60 * 1000),
    maxRetries: Math.min(Math.floor(Number(config.maxRetries) || 0), 10),
    retryDelayMs: positiveInt(config.retryDelayMs, DEFAULTS.retryDelayMs, 60_000),
    maxTasks: positiveInt(config.maxTasks, DEFAULTS.maxTasks, 64),
    keepBatches: positiveInt(config.keepBatches, DEFAULTS.keepBatches, 1000),
    isolateWorktrees: config.isolateWorktrees === true,
    enforceFileOwnership: config.enforceFileOwnership !== false,
    providerConcurrency: {},
    roles: {},
  };

  for (const [provider, cap] of Object.entries(config.providerConcurrency ?? {})) {
    const n = Number(cap);
    if (Number.isFinite(n) && n > 0) out.providerConcurrency[provider] = Math.floor(n);
  }

  for (const [name, role] of Object.entries(config.roles ?? {})) {
    if (!isPlainObject(role)) continue;
    out.roles[name] = normalizeRole(name, role);
  }

  if (Object.keys(out.roles).length === 0) {
    out.roles = { ...DEFAULTS.roles };
  }

  const requested = Array.isArray(config.defaultPlan)
    ? config.defaultPlan.filter((name) => out.roles[name])
    : [];
  out.defaultPlan = requested.length ? requested : [Object.keys(out.roles)[0]];

  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    lastError = `${configPath()}: "enabled" must be a boolean, using ${out.enabled}`;
  }

  return out;
}

/** Materialize one role with the top-level fallbacks applied. */
export function resolveRole(config, name) {
  const role = config.roles?.[name];
  if (!role) return undefined;
  return {
    ...role,
    timeoutMs: role.timeoutMs ?? config.timeoutMs,
    maxRetries: role.maxRetries ?? config.maxRetries,
    retryDelayMs: role.retryDelayMs ?? config.retryDelayMs,
    isolateWorktree: role.isolateWorktree ?? config.isolateWorktrees,
  };
}
