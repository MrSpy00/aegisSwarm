/**
 * Live test: the three paths the unit tests cannot reach.
 *
 *   planner     - no caller plan, several roles, so the architect actually runs
 *   concurrency - more workers than the cap, so the queue is exercised
 *   conflict    - two subtasks claim one file, so the batch must block
 *
 * Usage: node scripts/live-test2.mjs <planner|concurrency|conflict> <directory>
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { startServer, callTool, head } from "./mcp-client.mjs";

const mode = process.argv[2] ?? "planner";
const dir = resolve(process.argv[3] ?? process.cwd());
const client = startServer();

try {
  await client.connect();

  if (mode === "planner") {
    const started = Date.now();
    const report = await callTool(client, "aegisSwarm_run", {
      directory: dir,
      roles: ["coder", "reviewer"],
      task: `Create two separate files in ${dir}: gamma.txt containing exactly GAMMA and delta.txt containing exactly DELTA. Do not create any other file.`,
    });
    console.log(`elapsed_ms=${Date.now() - started}`);
    console.log(head(report, 12));

    const checks = [
      ["gamma.txt", "GAMMA"],
      ["delta.txt", "DELTA"],
    ];
    let failed = 0;
    for (const [name, want] of checks) {
      const path = resolve(dir, name);
      const ok = existsSync(path);
      if (!ok) failed++;
      console.log(`${ok ? "ok  " : "FAIL"} ${name} exists=${ok}`);
    }
    process.exitCode = failed ? 1 : 0;
  } else if (mode === "concurrency") {
    // Four workers against a default cap of three: one has to queue.
    const plan = ["w1", "w2", "w3", "w4"].map((name) => ({
      role: "coder",
      title: name,
      prompt: `Create the file ${dir}\\${name}.txt containing exactly ${name.toUpperCase()}. Then stop.`,
      files: [`${dir}\\${name}.txt`],
    }));
    const started = Date.now();
    const report = await callTool(client, "aegisSwarm_run", {
      task: "four independent files",
      directory: dir,
      plan,
    });
    console.log(`elapsed_ms=${Date.now() - started}`);
    console.log(head(report, 6));

    const status = await callTool(client, "aegisSwarm_status");
    console.log(status.split("\n").find((l) => l.startsWith("slots")) ?? "(no slots line)");

    const missing = ["w1", "w2", "w3", "w4"].filter((n) => !existsSync(resolve(dir, `${n}.txt`)));
    console.log(missing.length ? `MISSING ${missing.join(", ")}` : "all four files present");
    process.exitCode = missing.length ? 1 : 0;
  } else if (mode === "conflict") {
    const report = await callTool(client, "aegisSwarm_run", {
      task: "conflicting ownership",
      directory: dir,
      plan: [
        { role: "coder", title: "a", prompt: "write a", files: ["shared.txt"] },
        { role: "coder", title: "b", prompt: "write b", files: ["shared.txt"] },
      ],
    });
    const blocked = /BLOCKED: file ownership overlaps/.test(report);
    console.log(head(report, 8));
    console.log(blocked ? "ok   batch blocked before running" : "FAIL batch was not blocked");
    console.log(
      existsSync(resolve(dir, "shared.txt"))
        ? "FAIL shared.txt was written despite the conflict"
        : "ok   nothing was written",
    );
    process.exitCode = blocked ? 0 : 1;
  } else {
    console.error(`unknown mode "${mode}". Use planner, concurrency or conflict.`);
    process.exitCode = 2;
  }
} catch (error) {
  console.error("failed:", error.message);
  process.exitCode = 1;
} finally {
  client.close();
}
