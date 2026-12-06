/**
 * Live test: cancel a running swarm, then prove a fresh batch still works.
 *
 * This exercises the per-worker AbortController change: cancel must interrupt
 * the running worker, and the next batch must not inherit the abort.
 *
 * Usage: node scripts/live-test3.mjs <directory>
 */
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { startServer, callTool, head } from "./mcp-client.mjs";

const dir = resolve(process.argv[2] ?? process.cwd());
const client = startServer();
let failed = 0;

try {
  await client.connect();

  // A long worker: enough time to cancel it mid-flight.
  const pending = callTool(client, "aegisSwarm_run", {
    task: "slow filler work",
    directory: dir,
    plan: [
      {
        role: "coder",
        title: "slow",
        prompt: `Read every file in ${dir} one by one and write a summary of each into ${dir}\\summary.md. Take your time and inspect each file fully.`,
        files: [`${dir}\\summary.md`],
      },
    ],
  }).catch((error) => ({ error }));

  await new Promise((r) => setTimeout(r, 4000));

  const cancelled = await callTool(client, "aegisSwarm_cancel");
  console.log(`cancel: ${cancelled.trim()}`);

  const report = await pending;
  const text = typeof report === "string" ? report : "no report";
  const saidCancelled = /cancelled/i.test(text);
  console.log(saidCancelled ? "ok   the interrupted batch reports cancelled" : "FAIL batch did not report cancelled");
  if (!saidCancelled) failed++;

  // The next batch must run normally, not inherit the abort.
  const after = await callTool(client, "aegisSwarm_run", {
    task: "one file",
    directory: dir,
    plan: [
      {
        role: "coder",
        title: "after",
        prompt: `Create the file ${dir}\\after.txt containing exactly AFTER. Then stop.`,
        files: [`${dir}\\after.txt`],
      },
    ],
  });
  console.log(head(after, 5));

  const ok = after.includes("1/1 succeeded") && existsSync(resolve(dir, "after.txt"));
  console.log(`${ok ? "ok  " : "FAIL"} a fresh batch runs after a cancel`);
  if (!ok) failed++;

  if (existsSync(resolve(dir, "summary.md"))) {
    rmSync(resolve(dir, "summary.md"), { force: true });
  }
} catch (error) {
  console.error("failed:", error.message);
  failed++;
} finally {
  client.close();
  process.exitCode = failed ? 1 : 0;
}
