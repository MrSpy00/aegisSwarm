/**
 * The orchestration engine.
 *
 * It is transport agnostic: `createEngine` takes a `driver` that knows how to
 * talk to OpenCode (the plugin uses the in-process context, the MCP server uses
 * the HTTP API) and returns the operations both expose.
 *
 * Responsibilities kept here so both transports behave identically:
 *   - planning and plan validation
 *   - concurrency and provider caps
 *   - retry with backoff
 *   - deadlines and cancellation
 *   - optional per-worker git worktree isolation
 *   - batch persistence
 */
import { makeLimiter, withDeadline, delay, isRetryable, parseModel, formatModel } from "./limiter.js";
import { plannerPrompt, parsePlan, fallbackPlan, findFileConflicts } from "./plan.js";
import { assistantText, renderBatch } from "./report.js";
import { loadConfig, resolveRole, configError } from "./config.js";

let batchCounter = 0;

function batchID() {
  batchCounter += 1;
  return `b${batchCounter}-${Date.now().toString(36)}`;
}

/**
 * Roles that can actually write. A role bound to the `plan` agent is read-only:
 * it is the planner, so handing it an implementation task fails after the full
 * timeout. Falls back to every role when the config binds them all to `plan`.
 */
function writableRoles(config, roles) {
  const writable = roles.filter((name) => config.roles[name]?.agent !== "plan");
  return writable.length ? writable : roles;
}

/**
 * Read a stored batch into the current shape.
 * v1 of the plugin wrote `{ batchID, results: [{ role, sessionID, error }] }`;
 * accept both so upgrading does not lose history.
 */
export function normalizeBatch(record) {
  if (!record || typeof record !== "object") return null;
  if (record.id && Array.isArray(record.tasks)) return record;
  if (!record.batchID && !Array.isArray(record.results)) return null;

  return {
    id: record.batchID ?? record.id ?? "unknown",
    task: record.task ?? "",
    startedAt: record.startedAt ?? 0,
    finishedAt: record.finishedAt ?? 0,
    status: (record.results ?? []).every((r) => !r.error) ? "succeeded" : "partial",
    planSource: "legacy",
    tasks: (record.results ?? []).map((result) => ({
      role: result.role,
      title: result.role,
      status: result.error ? "failed" : "succeeded",
      error: result.error ?? null,
      sessionID: result.sessionID,
      chars: result.chars ?? 0,
      files: [],
      attempts: 1,
    })),
  };
}

/**
 * @param {object} options
 * @param {object} options.driver see README "driver contract"
 * @param {object} [options.storage] `{ get, set, remove, scan }`
 * @param {(message: string) => void} [options.log]
 */
export function createEngine({ driver, storage, log = () => {} }) {
  const running = new Map(); // taskID -> { sessionID, role, title, startedAt, controller }
  const activeControllers = new Set();
  const listeners = new Set();
  let limiter = null;
  let limiterKey = null;

  const emit = (event) => {
    for (const listener of listeners) {
      try {
        listener(event);
      } catch {
        /* a broken listener must not break the run */
      }
    }
  };

  /** Rebuild the limiter when the caps change, so edits apply live. */
  const limiterFor = (config) => {
    const key = JSON.stringify([config.maxConcurrency, config.providerConcurrency]);
    if (key !== limiterKey || !limiter) {
      limiter?.drain?.(new Error("limiter replaced by a config change"));
      limiter = makeLimiter(config.maxConcurrency, config.providerConcurrency, () => emit({ type: "concurrency" }));
      limiterKey = key;
    }
    return limiter;
  };

  /** Run one role in a fresh child session and return its result. */
  async function runTask(task, { config, batch, index, directory }) {
    const role = resolveRole(config, task.role);
    if (!role) {
      return { ...task, status: "failed", error: `unknown role "${task.role}"`, attempts: 0 };
    }

    const model = parseModel(task.model ?? role.model) ?? (await driver.defaultModel());
    const maxAttempts = Math.max(1, (role.maxRetries ?? 0) + 1);
    const controller = new AbortController();
    // Cancellation is per worker, not per engine: a batched run that starts
    // while another is still unwinding must not inherit its abort, and
    // `cancel` must reach every controller alive at the time it is called.
    activeControllers.add(controller);
    const taskID = `${batch.id}:${index}:${task.role}`;

    const isAbortError = (error) => /aborted|cancelled|canceled/i.test(String(error?.message ?? error));

    // A drained queue rejects the queued promise. That is cancellation, not a
    // failure: letting it escape Promise.all would sink the whole batch and
    // lose the record of the workers that did run.
    const startedAt = Date.now();
    const result = await limiterFor(config)(model, async () => {
      let lastError = null;
      // Created once per task, not once per attempt: a retry inside the same
      // worktree keeps the half-finished edits the previous attempt made. A
      // fresh worktree per attempt would also leak one directory per retry.
      let worktree;
      if (role.isolateWorktree) {
        try {
          worktree = await driver.createWorktree({ label: `${batch.id}-${index}` });
        } catch (error) {
          // A worktree that cannot be created is a real failure, not a cancel.
          return {
            ...task,
            status: "failed",
            error: `could not create a worktree: ${error?.message ?? error}`,
            attempts: 0,
          };
        }
      }

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (controller.signal.aborted) {
          return { ...task, worktree, status: "cancelled", error: "cancelled", attempts: attempt - 1 };
        }

        let sessionID;
        try {
          sessionID = await driver.createSession({
            title: `aegisSwarm:${batch.id}:${task.title}`,
            agent: role.agent,
            model,
            directory: worktree ?? directory,
          });

          running.set(taskID, {
            sessionID,
            role: task.role,
            title: task.title,
            startedAt: Date.now(),
            controller,
          });
          emit({ type: "start", taskID, sessionID, role: task.role, title: task.title });

          const promptText = [
            task.prompt,
            worktree
              ? `[You are working in your own git worktree at ${worktree}. Commit nothing; leave your changes in the working tree.]`
              : null,
            // A worker that starts a download and ends its turn looks successful
            // while the work is still pending; make synchronous completion part
            // of every prompt.
            "[Finish the work in this session. Do not leave background jobs or processes running when you reply. Your reply is the report.]",
          ]
            .filter(Boolean)
            .join("\n\n");

          const reply = await withDeadline(
            driver.runPrompt({ sessionID, text: promptText }),
            role.timeoutMs ?? config.timeoutMs,
            taskID,
            controller.signal,
          );

          const diff = await driver.sessionFiles(sessionID).catch(() => []);
          running.delete(taskID);

          if (!reply.text) {
            lastError = reply.error ?? "worker produced no text";
            // An empty reply is retryable only when the provider reported failure.
            if (!isRetryable(lastError) || attempt === maxAttempts) {
              return { ...task, sessionID, worktree, diff, status: "failed", error: lastError, attempts: attempt };
            }
          } else {
            return {
              ...task,
              sessionID,
              worktree,
              diff,
              status: "succeeded",
              text: reply.text,
              finish: reply.finish,
              attempts: attempt,
            };
          }
        } catch (error) {
          running.delete(taskID);
          // A deadline or transport error leaves the session alive; stop it so a
          // retry does not open a second session writing the same files.
          if (sessionID) await driver.interruptSession(sessionID).catch(() => {});
          lastError = String(error?.message ?? error);
          // An interrupt is not a failure and must not be retried.
          if (isAbortError(lastError) || controller.signal.aborted) {
            return { ...task, sessionID, worktree, status: "cancelled", error: "cancelled", attempts: attempt };
          }
          if (!isRetryable(lastError) || attempt === maxAttempts) {
            return { ...task, sessionID, worktree, status: "failed", error: lastError, attempts: attempt };
          }
        } finally {
          running.delete(taskID);
        }

        const backoff = (role.retryDelayMs ?? config.retryDelayMs) * 2 ** (attempt - 1);
        log(`retrying ${taskID} in ${backoff}ms after: ${lastError}`);
        emit({ type: "retry", taskID, role: task.role, title: task.title, attempt, error: lastError, delay: backoff });
        await delay(backoff, controller.signal);
      }

      if (controller.signal.aborted) {
        return { ...task, status: "cancelled", error: "cancelled", attempts: maxAttempts };
      }
      return { ...task, status: "failed", error: lastError ?? "unknown failure", attempts: maxAttempts };
    }).catch((error) => {
      // The limiter rejected before the job ran (drain, shutdown, config swap).
      return { ...task, status: "cancelled", error: String(error?.message ?? error), attempts: 0 };
    }).finally(() => {
      activeControllers.delete(controller);
    });

    emit({
      type: "finish",
      taskID,
      role: task.role,
      title: task.title,
      status: result.status,
      attempts: result.attempts ?? 0,
      seconds: Math.round((Date.now() - startedAt) / 1000),
    });
    return result;
  }

  /**
   * Ask the planner role for a plan.
   *
   * Planning uses the stateless generate endpoint rather than a session: a
   * planner does not need tools, and a session would pay the full tool prefix
   * cost (tens of thousands of tokens) for output that is just a JSON array.
   */
  async function planBatch({ task, roles, config, directory }) {
    const plannerRole = resolveRole(config, "architect");
    const workers = writableRoles(config, roles);
    const fallbackRole = config.defaultPlan?.find((name) => workers.includes(name)) ?? workers[0];

    if (!plannerRole || workers.length === 1) {
      return { tasks: fallbackPlan({ task, role: fallbackRole }), conflicts: [], source: "single role" };
    }

    const model = parseModel(plannerRole.model) ?? (await driver.defaultModel());
    const ask = () =>
      withDeadline(
        driver.generateText({
          model,
          directory,
          prompt: plannerPrompt({
            task,
            roles: workers,
            maxTasks: config.maxTasks,
            enforceFileOwnership: config.enforceFileOwnership,
          }),
        }),
        plannerRole.timeoutMs ?? config.timeoutMs,
        "planner",
      );

    try {
      let reply;
      try {
        reply = await ask();
      } catch (error) {
        // The service's model registry can be mid-refresh: a model that is
        // listed a second later fails with "Model not found". One short retry
        // beats silently degrading the batch to a single fallback task.
        if (!/model not found/i.test(String(error?.message ?? error))) throw error;
        await delay(1500);
        reply = await ask();
      }

      const parsed = parsePlan(reply.text, {
        roles: workers,
        maxTasks: config.maxTasks,
        enforceFileOwnership: config.enforceFileOwnership,
      });

      if (parsed.tasks.length === 0) {
        log(`planner unusable (${parsed.reason}); falling back to a single task`);
        return { tasks: fallbackPlan({ task, role: fallbackRole }), conflicts: [], source: "fallback" };
      }
      return { tasks: parsed.tasks, conflicts: parsed.conflicts, source: "planner" };
    } catch (error) {
      log(`planner failed (${error?.message ?? error}); falling back to a single task`);
      return { tasks: fallbackPlan({ task, role: fallbackRole }), conflicts: [], source: "fallback" };
    }
  }

  /**
   * Run a batch.
   * @returns {Promise<object>} the finished batch record
   */
  async function run({ task, plan, roles, directory }) {
    const config = loadConfig();
    if (!config.enabled) throw new Error("aegisSwarm is disabled in aegisSwarm.json");
    if (!task || typeof task !== "string" || !task.trim()) throw new Error("task is required");

    const allowed = Array.isArray(roles) && roles.length
      ? roles.filter((name) => config.roles[name])
      : Object.keys(config.roles);
    if (allowed.length === 0) throw new Error("no usable role selected");

    const id = batchID();
    const startedAt = Date.now();
    const batch = { id, task: task.slice(0, 4000), startedAt, tasks: [], status: "running" };

    let planned;
    if (Array.isArray(plan) && plan.length) {
      const normalized = plan
        .filter((item) => item && typeof item.prompt === "string" && item.prompt.trim())
        .slice(0, config.maxTasks)
        .map((item, index) => ({
          role: allowed.includes(item.role) ? item.role : writableRoles(config, allowed)[0],
          title: String(item.title ?? `task ${index + 1}`).slice(0, 80),
          prompt: item.prompt,
          files: Array.isArray(item.files) ? item.files : [],
          model: typeof item.model === "string" && item.model.includes("/") ? item.model : undefined,
        }));
      if (normalized.length === 0) throw new Error("plan contained no usable prompt");
      planned = {
        tasks: normalized,
        conflicts: config.enforceFileOwnership ? findFileConflicts(normalized) : [],
        source: "caller",
      };
    } else {
      planned = await planBatch({ task, roles: allowed, config, directory });
    }

    emit({ type: "plan", source: planned.source, tasks: planned.tasks.length, conflicts: planned.conflicts.length });

    if (planned.conflicts.length) {
      batch.status = "blocked";
      batch.finishedAt = Date.now();
      batch.conflicts = planned.conflicts;
      batch.tasks = planned.tasks.map((t) => ({ ...t, status: "blocked", attempts: 0 }));
      await persist(config, batch);
      return batch;
    }

    batch.planSource = planned.source;
    batch.status = "running";
    batch.tasks = planned.tasks.map((t) => ({ ...t, status: "pending" }));
    emit({ type: "batch", phase: "start", batch });

    const results = await Promise.all(
      batch.tasks.map((task_, index) => runTask(task_, { config, batch, index, directory })),
    );

    batch.tasks = results;
    batch.finishedAt = Date.now();
    const succeeded = results.filter((r) => r.status === "succeeded").length;
    const cancelledCount = results.filter((r) => r.status === "cancelled").length;
    batch.status =
      succeeded === results.length
        ? "succeeded"
        : succeeded > 0
          ? "partial"
          : cancelledCount === results.length
            ? "cancelled"
            : "failed";
    emit({ type: "batch", phase: "finish", batch });
    await persist(config, batch);
    return batch;
  }

  async function persist(config, batch) {
    if (!storage) return;
    try {
      await storage.set(`batch:${batch.id}`, {
        id: batch.id,
        task: batch.task,
        startedAt: batch.startedAt,
        finishedAt: batch.finishedAt,
        status: batch.status,
        planSource: batch.planSource,
        conflicts: batch.conflicts,
        tasks: batch.tasks.map((t) => ({
          role: t.role,
          title: t.title,
          status: t.status,
          error: t.error,
          sessions: t.sessionID,
          chars: t.text?.length ?? 0,
          files: t.diff ?? [],
          attempts: t.attempts,
          worktree: t.worktree,
        })),
      });
      await pruneBatches(config.keepBatches);
    } catch (error) {
      log(`could not persist batch ${batch.id}: ${error?.message ?? error}`);
    }
  }

  /**
   * Read every batch entry, following `next` cursors.
   *
   * `scan` is paginated, so a single call with a high limit is not "all of it":
   * a store with more records than one page silently hid the excess from both
   * pruning and listing.
   */
  async function scanAllBatches() {
    const entries = [];
    let after;
    for (let page = 0; page < 200; page++) {
      const result = await storage.scan({ prefix: "batch:", limit: 200, ...(after ? { after } : {}) });
      const pageEntries = result?.entries ?? [];
      entries.push(...pageEntries);
      if (!result?.next || pageEntries.length === 0) break;
      after = result.next;
    }
    return entries;
  }

  async function pruneBatches(keep) {
    if (!storage) return;
    const entries = (await scanAllBatches()).sort(
      (a, b) => (b.value?.finishedAt ?? 0) - (a.value?.finishedAt ?? 0),
    );
    for (const entry of entries.slice(keep)) await storage.remove(entry.key).catch(() => {});
  }

  async function listBatches(limit = 10) {
    if (!storage) return [];
    return (await scanAllBatches())
      .map((entry) => normalizeBatch(entry.value))
      .filter(Boolean)
      .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))
      .slice(0, limit);
  }

  async function getBatch(id) {
    if (!storage) return null;
    return normalizeBatch(await storage.get(`batch:${id}`));
  }

  /** Interrupt every worker of the current run. */
  async function cancel() {
    const entries = [...running.entries()];
    for (const controller of activeControllers) controller.abort();
    await Promise.allSettled(
      entries.map(([, entry]) => driver.interruptSession(entry.sessionID).catch(() => {})),
    );
    const dropped = limiter?.drain?.(new Error("cancelled")) ?? 0;
    running.clear();
    return { interrupted: entries.length + dropped };
  }

  function status() {
    const config = loadConfig();
    const now = Date.now();
    return {
      enabled: config.enabled,
      configError: configError(),
      concurrency: { global: config.maxConcurrency, perProvider: config.providerConcurrency },
      limits: limiter?.stats?.() ?? { active: 0, queued: 0 },
      roles: Object.fromEntries(
        Object.entries(config.roles).map(([name, role]) => [
          name,
          { agent: role.agent, model: role.model ?? "(session default)" },
        ]),
      ),
      defaultPlan: config.defaultPlan,
      running: [...running.entries()].map(([taskID, entry]) => ({
        taskID,
        role: entry.role,
        title: entry.title,
        sessionID: entry.sessionID,
        seconds: Math.round((now - entry.startedAt) / 1000),
      })),
    };
  }

  async function doctor() {
    const config = loadConfig();
    const checks = [];

    checks.push({
      name: "config",
      ok: !configError(),
      detail: configError() ?? "loaded",
    });

    let models = [];
    try {
      models = await driver.listModels();
      checks.push({ name: "models", ok: models.length > 0, detail: `${models.length} available` });
    } catch (error) {
      checks.push({ name: "models", ok: false, detail: String(error?.message ?? error) });
    }

    const available = new Set(models.map((m) => `${m.providerID}/${m.id}`));
    for (const [name, role] of Object.entries(config.roles)) {
      if (role.model) {
        checks.push({
          name: `role:${name}`,
          ok: available.size === 0 || available.has(role.model),
          detail: role.model,
        });
      } else {
        // Resolve the session default once per role that relies on it, so the
        // detail shows what the worker would actually use.
        const ref = formatModel(await driver.defaultModel()) ?? "unresolved";
        checks.push({ name: `role:${name}`, ok: true, detail: `session default (${ref})` });
      }
    }

    let agents = [];
    try {
      agents = await driver.listAgents();
      const ids = new Set(agents.map((a) => a.id));
      for (const [name, role] of Object.entries(config.roles)) {
        checks.push({
          name: `agent:${name}`,
          ok: ids.size === 0 || ids.has(role.agent),
          detail: role.agent,
        });
      }
    } catch (error) {
      checks.push({ name: "agents", ok: false, detail: String(error?.message ?? error) });
    }

    return { ok: checks.every((c) => c.ok), checks };
  }

  const onChange = (listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  return {
    run,
    cancel,
    status,
    doctor,
    listBatches,
    getBatch,
    render: renderBatch,
    onChange,
    get running() {
      return running.size;
    },
  };
}

export { assistantText, renderBatch, parseModel, formatModel };
