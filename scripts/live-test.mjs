/**
 * Live test: run a real swarm through the MCP server.
 *
 * Two workers, absolute paths, one file each. Verifies the files exist with the
 * expected content afterwards, so a green report cannot hide a silent failure.
 *
 * Usage: node scripts/live-test.mjs <directory>
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { startServer, callTool, head } from "./mcp-client.mjs";

const dir = resolve(process.argv[2] ?? process.cwd());
const client = startServer();

try {
  const info = await client.connect();
  console.log(`server: ${info?.name} ${info?.version}`);

  const started = Date.now();
  const report = await callTool(client, "aegisSwarm_run", {
    task: "Two independent single-line text files. Do nothing else.",
    directory: dir,
    plan: [
      {
        role: "coder",
        title: "alpha",
        prompt: `Create the file ${dir}\\alpha.txt containing exactly ALPHA. Do not create any other file.`,
        files: [`${dir}\\alpha.txt`],
      },
      {
        role: "coder",
        title: "beta",
        prompt: `Create the file ${dir}\\beta.txt containing exactly BETA. Do not create any other file.`,
        files: [`${dir}\\beta.txt`],
      },
    ],
  });

  console.log(`elapsed_ms=${Date.now() - started}`);
  console.log(head(report, 10));

  const checks = [
    ["alpha.txt", "ALPHA"],
    ["beta.txt", "BETA"],
  ];
  let failed = 0;
  for (const [name, want] of checks) {
    const path = resolve(dir, name);
    if (!existsSync(path)) {
      console.log(`MISSING ${path}`);
      failed++;
      continue;
    }
    const got = readFileSync(path, "utf8").trim();
    const ok = got === want;
    if (!ok) failed++;
    console.log(`${ok ? "ok  " : "FAIL"} ${name} = ${JSON.stringify(got)}`);
  }
  process.exitCode = failed ? 1 : 0;
} catch (error) {
  console.error("failed:", error.message);
  process.exitCode = 1;
} finally {
  client.close();
}
