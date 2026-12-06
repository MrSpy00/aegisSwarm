import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "src", "mcp", "server.js");
const child = spawn(process.execPath, [server], { stdio: ["pipe", "pipe", "pipe"] });

let buffer = "";
const pending = new Map();
let nextId = 1;

child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    const resolve = pending.get(message.id);
    if (resolve) {
      pending.delete(message.id);
      resolve(message);
    }
  }
});
child.stderr.setEncoding("utf8");
child.stderr.on("data", (chunk) => process.stderr.write(`[server] ${chunk}`));

function request(method, params, timeout = 900000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }
    }, timeout);
  });
}
const notify = (m, p) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: m, params: p })}\n`);
const textOf = (r) => r?.content?.map((c) => c.text).join("\n") ?? "";

const mode = process.argv[2] ?? "planner";
const dir = process.argv[3] ?? process.cwd();

try {
  await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  notify("notifications/initialized", {});

  const started = Date.now();

  if (mode === "planner") {
    // No caller plan: the architect must split it, and the roles list is > 1 so
    // the planner path is actually taken.
    const response = await request("tools/call", {
      name: "aegisSwarm_run",
      arguments: {
        directory: dir,
        roles: ["coder", "reviewer"],
        task: "Create two separate files in the current directory: gamma.txt containing exactly GAMMA and delta.txt containing exactly DELTA. Do not create any other file.",
      },
    });
    const body = textOf(response.result);
    console.log(`elapsed_ms=${Date.now() - started} isError=${response.result?.isError}`);
    console.log(body.split("\n").slice(0, 14).join("\n"));
  } else if (mode === "concurrency") {
    // Four workers, global cap is 3: forces one to queue.
    const plan = ["w1", "w2", "w3", "w4"].map((name) => ({
      role: "coder",
      title: name,
      prompt: `Create the file ${name}.txt containing exactly ${name.toUpperCase()}. Then stop.`,
      files: [`${name}.txt`],
    }));
    const response = await request("tools/call", {
      name: "aegisSwarm_run",
      arguments: { task: "four files", directory: dir, plan },
    });
    const body = textOf(response.result);
    console.log(`elapsed_ms=${Date.now() - started} isError=${response.result?.isError}`);
    console.log(body.split("\n").slice(0, 6).join("\n"));
    const status = await request("tools/call", { name: "aegisSwarm_status", arguments: {} });
    console.log("\nstatus slots:", textOf(status.result).split("\n").find((l) => l.startsWith("slots")));
  } else if (mode === "conflict") {
    const response = await request("tools/call", {
      name: "aegisSwarm_run",
      arguments: {
        task: "conflicting ownership",
        directory: dir,
        plan: [
          { role: "coder", title: "a", prompt: "write a", files: ["shared.txt"] },
          { role: "coder", title: "b", prompt: "write b", files: ["shared.txt"] },
        ],
      },
    });
    console.log(textOf(response.result).split("\n").slice(0, 8).join("\n"));
  }
} catch (error) {
  console.error("failed:", error.message);
} finally {
  child.stdin.end();
  child.kill();
  process.exit(0);
}
