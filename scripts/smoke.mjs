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

function request(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, resolve);
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }
    }, 120000);
  });
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
}

const text = (result) => result?.content?.map((c) => c.text).join("\n") ?? "";

try {
  const init = await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "1" },
  });
  console.log("initialize:", init.result?.serverInfo?.name, init.result?.protocolVersion);
  notify("notifications/initialized", {});

  const tools = await request("tools/list", {});
  const names = tools.result.tools.map((t) => t.name);
  console.log("tools:", names.length, names.join(", "));

  for (const name of ["aegisSwarm_doctor", "aegisSwarm_status", "aegisSwarm_batches"]) {
    const response = await request("tools/call", { name, arguments: {} });
    const body = text(response.result);
    console.log(`\n=== ${name} (isError=${response.result?.isError}) ===`);
    console.log(body.split("\n").slice(0, 22).join("\n"));
  }

  const missing = await request("tools/call", { name: "aegisSwarm_batch", arguments: { id: "nope" } });
  console.log("\n=== aegisSwarm_batch(nope) ===");
  console.log(text(missing.result));
} finally {
  child.stdin.end();
  child.kill();
}
