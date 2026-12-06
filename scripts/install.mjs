/**
 * Install aegisSwarm into the local OpenCode configuration.
 *
 * Idempotent: running it twice changes nothing the second time. It never
 * overwrites an edited config without a timestamped backup beside the original.
 *
 * Steps
 *   1. link the plugin directory into ~/.config/opencode/plugins/aegisSwarm
 *   2. add "./plugins/aegisSwarm" to the `plugins` array in opencode.json
 *   3. create aegisSwarm.json only when it does not exist yet
 *   4. register the MCP server (opt-in, --mcp)
 *
 * Usage: node scripts/install.mjs [--mcp] [--dry-run]
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const withMcp = args.has("--mcp");

const configRoot = process.env.OPENCODE_CONFIG_DIR ?? join(homedir(), ".config", "opencode");
const pluginsDir = join(configRoot, "plugins");
const pluginLink = join(pluginsDir, "aegisSwarm");
const configFile = join(configRoot, "opencode.json");
const swarmConfig = join(configRoot, "aegisSwarm.json");

const report = [];
const record = (action, detail) => {
  report.push(`${action.padEnd(10)} ${detail}`);
  if (!dryRun) console.log(`${action.padEnd(10)} ${detail}`);
};

function backup(path) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const target = `${path}.bak-aegisswarm-${stamp}`;
  if (!dryRun) copyFileSync(path, target);
  return target;
}

/** Read JSON while tolerating a UTF-8 BOM, which breaks JSON.parse. */
function readJson(path) {
  const raw = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw);
}

/** Write JSON without a BOM: OpenCode and most tooling reject one. */
function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8" });
}

// ---------------------------------------------------------------- 1. plugin

if (!existsSync(pluginsDir)) {
  record("mkdir", pluginsDir);
  if (!dryRun) mkdirSync(pluginsDir, { recursive: true });
}

if (existsSync(pluginLink)) {
  record("present", pluginLink);
} else if (existsSync(configFile) || existsSync(pluginsDir)) {
  record("link", `${pluginLink} -> ${projectRoot}`);
  if (!dryRun) {
    try {
      symlinkSync(projectRoot, pluginLink, "junction");
    } catch {
      // A junction needs no elevation on Windows; on other platforms use a
      // plain symlink, and fall back to a copy when neither is permitted.
      try {
        symlinkSync(projectRoot, pluginLink, "dir");
      } catch {
        record("copy", `${projectRoot} -> ${pluginLink} (no symlink privilege)`);
        if (!dryRun) {
          copyDir(projectRoot, pluginLink);
        }
      }
    }
  }
}

function copyDir(from, to) {
  // The plugin only needs what it imports at runtime. Copying scripts/, tests and
  // docs into the plugin directory just bloats it, and the source stays in place.
  const SKIP = new Set(["node_modules", ".git", "test", "scripts", "docs", "assets", "skills", ".github"]);
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory() && SKIP.has(entry.name)) continue;
    if (!entry.isDirectory() && /\.(md|svg)$/i.test(entry.name) && entry.name !== "LICENSE") continue;
    const source = join(from, entry.name);
    const target = join(to, entry.name);
    if (entry.isDirectory()) copyDir(source, target);
    else copyFileSync(source, target);
  }
}

// ---------------------------------------------------------------- 2. config

if (existsSync(configFile)) {
  const config = readJson(configFile);
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];

  if (plugins.includes("./plugins/aegisSwarm")) {
    record("present", 'opencode.json plugins entry');
  } else {
    const filtered = plugins.filter((entry) => !/aegisSwarm|plugins\/swarm/i.test(String(entry)));
    filtered.push("./plugins/aegisSwarm");
    config.plugins = filtered;
    record("update", `${configFile} (+ ./plugins/aegisSwarm)`);
    if (!dryRun) {
      record("backup", backup(configFile));
      writeJson(configFile, config);
    }
  }

  if (withMcp) {
    const mcp = config.mcp && typeof config.mcp === "object" ? config.mcp : {};
    if (mcp.aegisSwarm) {
      record("present", "opencode.json mcp.aegisSwarm");
    } else {
      mcp.aegisSwarm = {
        type: "local",
        enabled: true,
        command: [process.execPath, join(projectRoot, "src", "mcp", "server.js")],
      };
      config.mcp = mcp;
      record("update", `${configFile} (+ mcp.aegisSwarm)`);
      if (!dryRun) {
        record("backup", backup(configFile));
        writeJson(configFile, config);
      }
    }
  }
} else {
  record("skip", `${configFile} does not exist; start OpenCode once first`);
}

// ---------------------------------------------------------------- 3. swarm config

if (existsSync(swarmConfig)) {
  record("present", swarmConfig);
} else {
  const template = join(projectRoot, "config", "aegisSwarm.example.json");
  record("create", swarmConfig);
  if (!dryRun && existsSync(template)) copyFileSync(template, swarmConfig);
}

// ---------------------------------------------------------------- 4. verify

if (dryRun) {
  // A dry run writes nothing, so checking the result would always fail. Report
  // what it would do instead and exit zero unless something is genuinely wrong.
  const blockers = [];
  if (!existsSync(join(projectRoot, "src", "core", "engine.js"))) blockers.push("core missing from the repo");
  if (!existsSync(join(projectRoot, "src", "mcp", "server.js"))) blockers.push("mcp missing from the repo");
  if (!existsSync(join(projectRoot, "src", "plugin", "index.js"))) blockers.push("plugin missing from the repo");
  console.log("");
  for (const blocker of blockers) console.log(`FAIL ${blocker}`);
  if (!blockers.length) console.log("ok   dry run: the repo is complete, nothing was written");
  process.exit(blockers.length ? 1 : 0);
}

const checks = [];
checks.push({ name: "plugin", ok: existsSync(join(pluginLink, "src", "plugin", "index.js")) });
checks.push({
  name: "config",
  ok: !existsSync(configFile) || (readJson(configFile).plugins ?? []).includes("./plugins/aegisSwarm"),
});
checks.push({ name: "swarm config", ok: existsSync(swarmConfig) });
checks.push({ name: "core", ok: existsSync(join(projectRoot, "src", "core", "engine.js")) });
checks.push({ name: "mcp", ok: existsSync(join(projectRoot, "src", "mcp", "server.js")) });

console.log("");
for (const check of checks) console.log(`${check.ok ? "ok  " : "FAIL"} ${check.name}`);
process.exit(checks.every((c) => c.ok) ? 0 : 1);
