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
    const resolver = pending.get(message.id);
    if (resolver) {
      pending.delete(message.id);
      resolver(message);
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

const notify = (method, params) =>
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);

const textOf = (result) => result?.content?.map((c) => c.text).join("\n") ?? "";

try {
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "live", version: "1" },
  });
  notify("notifications/initialized", {});

  const dir = process.argv[2] ?? process.cwd();
  const started = Date.now();

  const response = await request("tools/call", {
    name: "aegisSwarm_run",
    arguments: {
      task: "Two independent single-line text files. Do nothing else.",
      directory: dir,
      plan: [
        {
          role: "coder",
          title: "alpha",
          prompt: "Create the file alpha.txt in the current directory containing exactly: ALPHA. Then stop.",
          files: ["alpha.txt"],
        },
        {
          role: "coder",
          title: "beta",
          prompt: "Create the file beta.txt in the current directory containing exactly: BETA. Then stop.",
          files: ["beta.txt"],
        },
      ],
    },
  });

  const body = textOf(response.result);
  console.log(`elapsed_ms=${Date.now() - started} isError=${response.result?.isError}`);
  console.log(body.slice(0, 2500));
} catch (error) {
  console.error("failed:", error.message);
} finally {
  child.stdin.end();
  child.kill();
  process.exit(0);
}
