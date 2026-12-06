/**
 * Smoke test: does the MCP server start, list its tools and reach the service?
 *
 * No tokens are spent. Every call here is read-only.
 *
 * Usage: node scripts/smoke.mjs
 */
import { startServer, callTool, head } from "./mcp-client.mjs";

const client = startServer({ timeout: 30_000 });

try {
  const info = await client.connect();
  console.log(`initialize: ${info?.name} ${info?.protocolVersion ?? ""}`.trim());

  const listed = await client.request("tools/list", {});
  const tools = listed.result?.tools ?? [];
  console.log(`tools: ${tools.length} ${tools.map((t) => t.name).join(", ")}`);

  for (const name of ["aegisSwarm_doctor", "aegisSwarm_status", "aegisSwarm_batches"]) {
    const text = await callTool(client, name);
    console.log(`\n=== ${name} ===`);
    console.log(head(text, 16));
  }

  const missing = await callTool(client, "aegisSwarm_batch", { id: "nope" });
  console.log("\n=== aegisSwarm_batch(nope) ===");
  console.log(missing);
} catch (error) {
  console.error("failed:", error.message);
  process.exitCode = 1;
} finally {
  client.close();
}
