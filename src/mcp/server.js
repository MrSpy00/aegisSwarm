/**
 * aegisSwarm MCP server (stdio, JSON-RPC 2.0).
 *
 * Any MCP client (OpenCode, Claude Code, Cursor, Codex, Gemini CLI) can run a
 * swarm through this process. It talks to the local OpenCode service over HTTP,
 * so the workers run inside the same service the rest of the tooling uses.
 *
 * Discovery of that service mirrors the CLI: read the registration file at
 * ~/.local/state/opencode/service.json (or $XDG_STATE_HOME) and authenticate
 * with HTTP basic using the password it holds.
 */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createEngine } from "../core/engine.js";
import { renderBatch, assistantText } from "../core/report.js";
import { loadConfig, configPath, configError } from "../core/config.js";

const SERVER_INFO = { name: "aegis-swarm", version: "0.1" };
const PROTOCOL_VERSION = "2025-06-18";

// ---------------------------------------------------------------- service

function stateRoot() {
  // Mirrors the CLI's own roots resolution: XDG_STATE_HOME, else ~/.local/state.
  const xdg = process.env.XDG_STATE_HOME;
  if (xdg) return join(xdg, "opencode");
  return join(homedir(), ".local", "state", "opencode");
}

function readService() {
  const explicit = process.env.AEGIS_SWARM_SERVICE;
  const candidates = [
    explicit,
    process.env.OPENCODE_SERVICE_FILE,
    join(stateRoot(), "service.json"),
    join(process.env.LOCALAPPDATA ?? homedir(), "opencode", "service.json"),
  ].filter(Boolean);

  for (const path of candidates) {
    try {
      const info = JSON.parse(readFileSync(path, "utf8"));
      if (info?.url) return { ...info, path };
    } catch {
      /* try the next candidate */
    }
  }
  return null;
}

function makeClient(service) {
  const base = service.url.replace(/\/$/, "");
  const headers = { "content-type": "application/json" };
  if (service.password) {
    headers.authorization = `Basic ${Buffer.from(`opencode:${service.password}`).toString("base64")}`;
  }

  async function call(method, path, body) {
    const response = await fetch(base + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      /* keep the raw text */
    }
    if (!response.ok) {
      const message = parsed?.message ?? parsed?._tag ?? text ?? response.statusText;
      throw new Error(`${method.toUpperCase()} ${path} -> ${response.status}: ${message}`);
    }
    return parsed;
  }

  return { call, base };
}

// ---------------------------------------------------------------- storage

/**
 * Batch records live next to the service registration so they survive a
 * restart. A single JSON file keeps the MCP server dependency-free; batches are
 * small metadata records, not full transcripts.
 *
 * Writes go through a temporary file and a rename so a crash mid-write cannot
 * truncate the history. Reads tolerate a missing or damaged file.
 *
 * Exported for tests: the pagination and atomic-write behaviour is worth
 * asserting without starting the whole server.
 */
export function makeFileStorage(file) {
  const read = () => {
    try {
      const data = JSON.parse(readFileSync(file, "utf8"));
      return data && typeof data === "object" ? data : {};
    } catch {
      return {};
    }
  };
  const write = (data) => {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(data, null, 2), "utf8");
    renameSync(temporary, file);
  };

  return {
    async get(key) {
      return read()[key];
    },
    async set(key, value) {
      const data = read();
      data[key] = value;
      write(data);
    },
    async remove(key) {
      const data = read();
      delete data[key];
      write(data);
    },
    /**
     * Keys are stored in insertion order. `next` is the last key of this page
     * when more remain, matching the plugin's paged storage; without it the
     * engine stopped at the first page and both listing and pruning went blind
     * to every later record.
     */
    async scan({ prefix = "", limit = 100, after } = {}) {
      const all = Object.entries(read()).filter(([key]) => key.startsWith(prefix));
      const start = after ? all.findIndex(([key]) => key === after) + 1 : 0;
      const slice = all.slice(start, start + limit);
      return {
        entries: slice.map(([key, value]) => ({ key, value })),
        next: start + limit < all.length ? slice.at(-1)?.[0] : undefined,
      };
    },
  };
}

// ---------------------------------------------------------------- driver

function makeDriver(client) {
  return {
    async defaultModel() {
      const result = await client.call("get", "/api/model/default");
      const model = result?.data;
      if (!model) return undefined;
      return {
        providerID: model.providerID,
        id: model.modelID ?? model.id,
        ...(model.variant ? { variant: model.variant } : {}),
      };
    },

    async listModels() {
      const result = await client.call("get", "/api/model");
      return (result?.data ?? []).map((model) => ({
        providerID: model.providerID,
        id: model.modelID ?? model.id,
        name: model.name,
      }));
    },

    async listAgents() {
      const result = await client.call("get", "/api/agent");
      return (result?.data ?? []).map((agent) => ({ id: agent.id, name: agent.name }));
    },

    async createSession({ title, agent, model, directory }) {
      const body = { title };
      if (agent) body.agent = agent;
      if (model) body.model = model;
      if (directory) body.location = { directory };
      const result = await client.call("post", "/api/session", body);
      const id = result?.data?.id;
      if (!id) throw new Error("session create returned no id");
      return id;
    },

    async runPrompt({ sessionID, text }) {
      const promptResult = await client.call("post", `/api/session/${sessionID}/prompt`, { text });
      const messageID = promptResult?.data?.id;
      await client.call("post", `/api/experimental/session/${sessionID}/wait`);
      const messages = await client.call("get", `/api/session/${sessionID}/context`);
      return assistantText(messages, messageID);
    },

    async interruptSession(sessionID) {
      await client.call("post", `/api/session/${sessionID}/interrupt`, { resume: false });
    },

    /** Stateless, tool-free text generation: what the planner needs. */
    async generateText({ model, prompt }) {
      const result = await client.call("post", "/api/experimental/generate/text", { model, prompt });
      return { text: result?.data?.text ?? result?.text ?? "" };
    },

    async sessionFiles(sessionID) {
      const result = await client.call("get", `/api/session/${sessionID}/diff`);
      return (result?.data ?? []).map((entry) => entry.file).filter(Boolean);
    },

    async createWorktree({ label }) {
      // Worktree.CreateInput requires projectID; `name` labels the branch and the
      // service picks and returns the actual path.
      const location = await client.call("get", "/api/location");
      const result = await client.call("post", "/api/worktree", {
        projectID: location.data.project.id,
        from: location.data.directory,
        name: label,
      });
      const directory = result?.data?.directory;
      if (!directory) throw new Error("worktree create returned no directory");
      return directory;
    },

    async removeWorktree(directory) {
      // The route is a DELETE on the collection, not POST /remove (that 404s).
      const location = await client.call("get", "/api/location");
      await client.call("delete", "/api/worktree", {
        projectID: location.data.project.id,
        directory,
        force: false,
      });
    },
  };
}

// ---------------------------------------------------------------- tools

const TOOLS = [
  {
    name: "aegisSwarm_run",
    description:
      "Run a task as a parallel swarm. A planner splits it into independent subtasks, then one OpenCode session per subtask runs concurrently using the configured role models. Returns every worker's output.",
    inputSchema: {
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
          description: "Restrict to these role names.",
        },
        directory: {
          type: "string",
          description: "Repository directory the workers operate in. Defaults to the server's location.",
        },
      },
      required: ["task"],
    },
  },
  {
    name: "aegisSwarm_status",
    description: "Show aegisSwarm configuration, live concurrency, running workers and recent batches.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "aegisSwarm_batches",
    description: "List recent aegisSwarm batches, newest first.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number", description: "How many batches to return (default 10)." } },
    },
  },
  {
    name: "aegisSwarm_batch",
    description: "Read one stored batch record by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
  {
    name: "aegisSwarm_cancel",
    description: "Interrupt every running aegisSwarm worker and drop queued subtasks.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "aegisSwarm_doctor",
    description: "Check the aegisSwarm configuration, models, agents and OpenCode service connection.",
    inputSchema: { type: "object", properties: {} },
  },
];

// ---------------------------------------------------------------- rpc

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function fail(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

let engine = null;

function getEngine(client) {
  if (!engine) {
    engine = createEngine({
      driver: makeDriver(client),
      storage: makeFileStorage(join(stateRoot(), "aegis-swarm-batches.json")),
      log: (message) => process.stderr.write(`[aegis-swarm] ${message}\n`),
    });
  }
  return engine;
}

async function handleTool(name, args) {
  const service = readService();
  if (!service) {
    throw new Error(
      `OpenCode service not found. Start OpenCode once, or set AEGIS_SWARM_SERVICE to its service.json path. Looked in ${stateRoot()}.`,
    );
  }
  const client = makeClient(service);

  if (name === "aegisSwarm_doctor") {
    const config = loadConfig();
    const lines = [
      "aegisSwarm doctor",
      `service: ${service.url} (version ${service.version ?? "unknown"})`,
      `config: ${configPath()}`,
      `config error: ${configError() ?? "none"}`,
      `enabled: ${config.enabled}`,
      `concurrency: global ${config.maxConcurrency}, per-provider ${JSON.stringify(config.providerConcurrency)}`,
      "",
      "roles:",
      ...Object.entries(config.roles).map(([role, value]) => `  ${role}: agent=${value.agent} model=${value.model ?? "(session default)"}`),
    ];
    try {
      const models = await client.call("get", "/api/model");
      const available = new Set((models?.data ?? []).map((m) => `${m.providerID}/${m.modelID ?? m.id}`));
      lines.push("", `models available: ${available.size}`);
      for (const [role, value] of Object.entries(config.roles)) {
        if (!value.model) continue;
        lines.push(
          `  ${available.size === 0 || available.has(value.model) ? "ok  " : "FAIL"} ${role} -> ${value.model}`,
        );
      }
      const agents = await client.call("get", "/api/agent");
      const ids = new Set((agents?.data ?? []).map((a) => a.id));
      lines.push("", `agents available: ${ids.size}`);
      for (const [role, value] of Object.entries(config.roles)) {
        lines.push(`  ${ids.has(value.agent) ? "ok  " : "FAIL"} ${role} -> ${value.agent}`);
      }
    } catch (error) {
      lines.push("", `service check failed: ${error.message}`);
    }
    return lines.join("\n");
  }

  const swarm = getEngine(client);

  switch (name) {
    case "aegisSwarm_run": {
      const batch = await swarm.run({
        task: args.task,
        plan: args.plan,
        roles: args.roles,
        directory: args.directory,
      });
      return renderBatch(batch);
    }
    case "aegisSwarm_status": {
      const status = swarm.status();
      return [
        `enabled: ${status.enabled}`,
        `service: ${service.url}`,
        `concurrency: global ${status.concurrency.global}, per-provider ${JSON.stringify(status.concurrency.perProvider)}`,
        `slots: ${status.limits.active ?? 0} running, ${status.limits.queued ?? 0} queued`,
        "",
        "roles:",
        ...Object.entries(status.roles).map(([role, value]) => `  ${role}: agent=${value.agent} model=${value.model}`),
        "",
        `running (${status.running.length}):`,
        ...(status.running.length ? status.running.map((r) => `  ${r.taskID} - ${r.seconds}s`) : ["  none"]),
      ].join("\n");
    }
    case "aegisSwarm_batches": {
      const batches = await swarm.listBatches(args.limit ?? 10);
      if (!batches.length) return "no batches recorded yet";
      return batches
        .map(
          (batch) =>
            `${batch.id} - ${batch.status}, ${batch.tasks?.length ?? 0} tasks, ${new Date(
              batch.finishedAt ?? batch.startedAt ?? 0,
            ).toISOString()}`,
        )
        .join("\n");
    }
    case "aegisSwarm_batch": {
      const batch = await swarm.getBatch(args.id);
      return batch ? JSON.stringify(batch, null, 2) : `no batch with id ${args.id}`;
    }
    case "aegisSwarm_cancel": {
      const { interrupted } = await swarm.cancel();
      return `interrupted ${interrupted} worker(s)`;
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

async function handle(message) {
  const { id, method, params } = message;

  if (method === "initialize") {
    reply(id, {
      protocolVersion: params?.protocolVersion ?? PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: SERVER_INFO,
    });
    return;
  }

  if (method === "tools/list") {
    reply(id, { tools: TOOLS });
    return;
  }

  if (method === "tools/call") {
    const name = params?.name;
    try {
      const text = await handleTool(name, params?.arguments ?? {});
      reply(id, { content: [{ type: "text", text }], isError: false });
    } catch (error) {
      reply(id, {
        content: [{ type: "text", text: `aegisSwarm error: ${error?.message ?? error}` }],
        isError: true,
      });
    }
    return;
  }

  if (method === "ping") {
    reply(id, {});
    return;
  }

  if (method?.startsWith("notifications/")) return;

  fail(id, -32601, `method not found: ${method}`);
}

// ---------------------------------------------------------------- stdio

// Only wire the stdio loop when this file is the entry point. Importing it for
// tests must not attach a stdin listener that keeps the process alive.
const isEntryPoint =
  process.argv[1] !== undefined && pathToFileURL(process.argv[1]).href === import.meta.url;

if (isEntryPoint) {
  let buffer = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        fail(null, -32700, "parse error");
        continue;
      }
      handle(message).catch((error) => fail(message?.id ?? null, -32603, String(error?.message ?? error)));
    }
  });

  process.stdin.on("end", () => process.exit(0));

  process.on("SIGTERM", () => process.exit(0));
  process.on("SIGINT", () => process.exit(0));
}
