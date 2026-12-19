/**
 * OpenCode V2 plugin transport.
 *
 * Everything here is a thin adapter: the engine owns all behaviour, this file
 * only knows how to reach `ctx.session`, `ctx.worktree`, `ctx.model` and
 * `ctx.storage`, and how to register tools and the slash command.
 *
 * Loaded by OpenCode as `plugins/aegisSwarm/` (see scripts/install.mjs).
 */
import { Plugin } from "@opencode/plugin";
import { createEngine } from "../core/engine.js";
import { renderBatch, assistantText } from "../core/report.js";
import { loadConfig } from "../core/config.js";

const PLUGIN_ID = "aegisSwarm";

/** Build the engine driver from an OpenCode plugin context. */
function makeDriver(ctx) {
  let cachedModels = null;
  let cachedAgents = null;

  return {
    async defaultModel() {
      // `model.list()[0]` is just the first model alphabetically, not the user's
      // default. `model.default()` is the selection the location resolves to.
      try {
        const result = await ctx.model.default();
        const model = result?.data ?? result;
        if (model?.providerID) {
          return {
            providerID: model.providerID,
            id: model.modelID ?? model.id,
            ...(model.variant ? { variant: model.variant } : {}),
          };
        }
      } catch {
        /* fall through to undefined: the session keeps its own model */
      }
      return undefined;
    },

    async listModels() {
      if (cachedModels) return cachedModels;
      const result = await ctx.model.list();
      cachedModels = (result?.data ?? result ?? []).map((model) => ({
        providerID: model.providerID,
        id: model.modelID ?? model.id,
        name: model.name,
      }));
      return cachedModels;
    },

    async listAgents() {
      if (cachedAgents) return cachedAgents;
      const result = await ctx.agent.list();
      cachedAgents = (result?.data ?? result ?? []).map((agent) => ({ id: agent.id, name: agent.name }));
      return cachedAgents;
    },

    async createSession({ title, agent, model, directory }) {
      const created = await ctx.session.create({
        title,
        agent: agent ?? undefined,
        model: model ?? undefined,
        location: directory ? { directory } : undefined,
      });
      const id = created?.id ?? created?.data?.id;
      if (!id) throw new Error("session.create returned no id");
      return id;
    },

    async runPrompt({ sessionID, text }) {
      await ctx.session.prompt({ sessionID, text });
      await ctx.session.wait({ sessionID });
      const messages = await ctx.session.context({ sessionID });
      return assistantText(messages);
    },

    async interruptSession(sessionID) {
      await ctx.session.interrupt({ sessionID, resume: false });
    },

    /** Stateless, tool-free text generation: what the planner needs. */
    async generateText({ model, prompt }) {
      const result = await ctx.experimental.generate.text({ model, prompt });
      return { text: result?.text ?? result?.data?.text ?? "" };
    },

    async sessionFiles(sessionID) {
      const diff = await ctx.session.diff({ sessionID });
      const list = Array.isArray(diff) ? diff : (diff?.data ?? []);
      return list.map((entry) => entry?.file).filter(Boolean);
    },

    async createWorktree({ label }) {
      // Worktree.CreateInput: projectID is the only required field; `directory`
      // is the suggested destination and `name` labels the branch. The strategy
      // decides the real path and returns it.
      const created = await ctx.worktree.create({
        projectID: ctx.location.project.id,
        from: ctx.location.directory,
        name: label,
      });
      const directory = created?.directory ?? created?.data?.directory;
      if (!directory) throw new Error("worktree.create returned no directory");
      return directory;
    },

    async removeWorktree(directory) {
      await ctx.worktree.remove({ projectID: ctx.location.project.id, directory, force: false });
    },
  };
}

/** Storage adapter over ctx.storage. */
function makeStorage(ctx) {
  return {
    get: (key) => ctx.storage.get(key),
    set: (key, value) => ctx.storage.set(key, value),
    remove: (key) => ctx.storage.remove(key),
    scan: (options) => ctx.storage.scan(options),
  };
}

function textResult(content, metadata) {
  return { content, metadata };
}

/**
 * Turn engine events into one-line progress updates. The slash command sends
 * them as synthetic messages (resume:false) so they appear in the transcript
 * without starting a model turn; the tool sends them as tool-call metadata.
 */
function makeBatchProgress({ engine, notify }) {
  const startedAt = Date.now();
  let lastAt = 0;
  let disposed = false;

  const send = (text, label) => {
    if (disposed) return;
    lastAt = Date.now();
    try {
      Promise.resolve(notify(text, label)).catch(() => {});
    } catch {
      /* progress must never break the run */
    }
  };

  const onEvent = (event) => {
    if (disposed) return;
    if (event.type === "batch" && event.phase === "start") {
      send(`${event.batch.id}: started`, "aegisSwarm started");
    } else if (event.type === "plan") {
      if (event.conflicts) {
        send(`blocked: ${event.conflicts} file conflict(s), nothing will run`, "aegisSwarm blocked");
      } else {
        send(`plan: ${event.tasks} tasks (${event.source})`, "aegisSwarm plan");
      }
    } else if (event.type === "start") {
      send(`[${event.role}] ${event.title} — running`, `aegisSwarm: ${event.title}`);
    } else if (event.type === "finish") {
      const attempts = event.attempts > 1 ? `, ${event.attempts} attempts` : "";
      send(
        `[${event.role}] ${event.title} — ${event.status} in ${event.seconds}s${attempts}`,
        `aegisSwarm: ${event.title} ${event.status}`,
      );
    } else if (event.type === "retry") {
      send(
        `[${event.role}] ${event.title} — retry ${event.attempt} in ${Math.round(event.delay / 1000)}s: ${event.error}`,
        "aegisSwarm retry",
      );
    }
  };

  // A single long task would otherwise show nothing between start and finish.
  const timer = setInterval(() => {
    if (disposed || Date.now() - lastAt < 45_000) return;
    const status = engine.status();
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    send(
      `still running: ${status.limits.active} running, ${status.limits.queued} queued, ${elapsed}s`,
      "aegisSwarm heartbeat",
    );
  }, 15_000);
  timer.unref?.();

  return {
    note: send,
    onEvent,
    dispose() {
      disposed = true;
      clearInterval(timer);
    },
  };
}

export default Plugin.define({
  id: PLUGIN_ID,

  async setup(ctx) {
    const config = loadConfig();
    if (!config.enabled) return;

    const engine = createEngine({
      driver: makeDriver(ctx),
      storage: makeStorage(ctx),
      log: (message) => console.error(`[${PLUGIN_ID}] ${message}`),
    });

    await ctx.tool.transform((tools) => {
      tools.add({
        name: "aegisSwarm_run",
        description:
          "Run a task as a parallel swarm. A planner splits it into independent subtasks, then one child session per subtask runs concurrently using the configured role models. Returns every worker's output.",
        input: {
          type: "object",
          properties: {
            task: { type: "string", description: "The complete task to accomplish." },
            plan: {
              type: "array",
              description: "Skip planning and run these subtasks directly.",
              items: {
                type: "object",
                properties: {
                  role: { type: "string" },
                  title: { type: "string" },
                  prompt: { type: "string" },
                  files: { type: "array", items: { type: "string" } },
                  model: { type: "string", description: "provider/model override" },
                },
                required: ["prompt"],
              },
            },
            roles: {
              type: "array",
              items: { type: "string" },
              description: "Restrict to these role names (defaults to every configured role).",
            },
            directory: {
              type: "string",
              description: "Directory the workers operate in. Defaults to the current project.",
            },
          },
          required: ["task"],
        },
        options: { codemode: true },
        execute: async (input, context) => {
          const progress = makeBatchProgress({
            engine,
            notify: (text) => context.progress?.({ status: text }),
          });
          const stop = engine.onChange(progress.onEvent);
          // Stopping the tool call stops the swarm instead of leaving it running.
          const onAbort = () => void engine.cancel().catch(() => {});
          context.signal?.addEventListener("abort", onAbort, { once: true });
          try {
            const batch = await engine.run({
              task: input.task,
              plan: input.plan,
              roles: input.roles,
              directory: input.directory,
            });
            return textResult(renderBatch(batch), {
              batchID: batch.id,
              status: batch.status,
              succeeded: batch.tasks.filter((t) => t.status === "succeeded").length,
              failed: batch.tasks.filter((t) => t.status === "failed").length,
            });
          } finally {
            stop();
            progress.dispose();
            context.signal?.removeEventListener("abort", onAbort);
          }
        },
      });

      tools.add({
        name: "aegisSwarm_status",
        description: "Show aegisSwarm configuration, live concurrency, running workers and recent batches.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: true },
        execute: async () => {
          const status = engine.status();
          const recent = await engine.listBatches(5);
          const lines = [
            `enabled: ${status.enabled}`,
            `concurrency: global ${status.concurrency.global}, per-provider ${JSON.stringify(
              status.concurrency.perProvider,
            )}`,
            `slots: ${status.limits.active} running, ${status.limits.queued} queued`,
            "",
            "roles:",
            ...Object.entries(status.roles).map(
              ([name, role]) => `  ${name}: agent=${role.agent} model=${role.model}`,
            ),
            "",
            `running (${status.running.length}):`,
            ...(status.running.length
              ? status.running.map((r) => `  ${r.taskID} - ${r.seconds}s`)
              : ["  none"]),
            "",
            "recent batches:",
            ...(recent.length
              ? recent.map(
                  (b) =>
                    `  ${b.id} - ${b.status}, ${b.tasks?.length ?? 0} tasks, ${new Date(
                      b.finishedAt ?? b.startedAt ?? 0,
                    ).toISOString()}`,
                )
              : ["  none"]),
          ];
          if (status.configError) lines.push("", `config warning: ${status.configError}`);
          return textResult(lines.join("\n"), { running: status.running.length });
        },
      });

      tools.add({
        name: "aegisSwarm_cancel",
        description: "Interrupt every running aegisSwarm worker and drop queued subtasks.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: true },
        execute: async () => {
          const { interrupted } = await engine.cancel();
          return textResult(`interrupted ${interrupted} worker(s)`);
        },
      });

      tools.add({
        name: "aegisSwarm_doctor",
        description: "Check the aegisSwarm configuration, models and agents, and report what would fail.",
        input: { type: "object", properties: {}, additionalProperties: false },
        options: { codemode: true },
        execute: async () => {
          const report = await engine.doctor();
          const lines = [
            report.ok ? "aegisSwarm: all checks passed" : "aegisSwarm: problems found",
            "",
            ...report.checks.map((c) => `${c.ok ? "ok  " : "FAIL"} ${c.name}: ${c.detail}`),
          ];
          return textResult(lines.join("\n"), { ok: report.ok });
        },
      });
    });

    await ctx.command.transform((commands) => {
      const run = async ({ sessionID, prompt, delivery }) => {
        const task = (prompt?.text ?? "").trim();
        if (!task) {
          await ctx.session.prompt({
            sessionID,
            delivery,
            text: [
              "Usage: `/aegis <task>` (alias `/swarm <task>`)",
              "",
              "The planner splits the task into independent subtasks that run in parallel,",
              "each in its own session with the role's model. Cancel with `aegisSwarm_cancel`.",
            ].join("\n"),
          });
          return;
        }

        const progress = makeBatchProgress({
          engine,
          notify: (text, label) =>
            ctx.session
              .synthetic({
                sessionID,
                text: `[aegisSwarm] ${text}`,
                description: label,
                metadata: { aegisSwarm: true, kind: "progress" },
                resume: false,
              })
              .catch(() => {}),
        });
        const stop = engine.onChange(progress.onEvent);
        progress.note("starting: planning…", "aegisSwarm starting");

        try {
          const batch = await engine.run({ task }).catch((error) => ({ error }));
          if (batch.error) {
            await ctx.session.prompt({
              sessionID,
              delivery,
              text: `aegisSwarm failed to start: ${batch.error.message ?? batch.error}`,
            });
            return;
          }

          await ctx.session.prompt({ sessionID, delivery, text: renderBatch(batch) });
        } finally {
          stop();
          progress.dispose();
        }
      };

      commands.add({
        name: "aegis",
        description: "Run a task as a parallel aegisSwarm of role-specific agents",
        execute: run,
      });
      commands.add({
        name: "swarm",
        description: "Alias for /aegis: run a parallel aegisSwarm",
        execute: run,
      });
    });

    return () => {
      engine.cancel().catch(() => {});
    };
  },
});
