/**
 * Minimal MCP stdio client for the live test scripts.
 *
 * Speaks JSON-RPC over the server's stdin/stdout, one JSON object per line, and
 * keeps the whole thing dependency free. Exported so every live test shares one
 * implementation instead of copy-pasting it.
 */
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

/** Start the aegisSwarm MCP server and return a small request/notify pair. */
export function startServer({ timeout = 15 * 60 * 1000 } = {}) {
  const serverPath = join(here, "..", "src", "mcp", "server.js");
  const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "pipe"] });

  let buffer = "";
  let nextId = 1;
  const pending = new Map();

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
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
        continue;
      }
      const entry = pending.get(message.id);
      if (!entry) continue;
      pending.delete(message.id);
      // Each request owns its timer; leaving them armed kept the process alive
      // for the full timeout even after every reply had arrived.
      clearTimeout(entry.timer);
      entry.resolve(message);
    }
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => process.stderr.write(`[server] ${chunk}`));

  function request(method, params, ms = timeout) {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}`));
      }, ms);
      timer.unref?.();
      pending.set(id, { resolve, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  const notify = (method, params) =>
    child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);

  async function connect() {
    const init = await request("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "aegis-live-test", version: "1" },
    });
    notify("notifications/initialized", {});
    return init.result?.serverInfo;
  }

  function close() {
    for (const [, entry] of pending) clearTimeout(entry.timer);
    pending.clear();
    child.stdin.end();
    child.kill();
  }

  return { request, notify, connect, close };
}

/** Flatten a tools/call result into its text payload. */
export function textOf(result) {
  return result?.content?.map((c) => c.text).join("\n") ?? "";
}

/** Call one tool and return its text, throwing on isError. */
export async function callTool(client, name, args = {}) {
  const response = await client.request("tools/call", { name, arguments: args });
  const text = textOf(response.result);
  if (response.result?.isError) throw new Error(text || `${name} failed`);
  return text;
}

/** Print the first N lines of a report, so a long worker reply does not flood. */
export function head(text, lines = 14) {
  return text.split("\n").slice(0, lines).join("\n");
}
