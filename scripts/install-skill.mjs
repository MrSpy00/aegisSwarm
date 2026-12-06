/**
 * Link the aegis-swarm skill into every agent client present on this machine.
 *
 * The canonical copy lives in this repo under skills/aegis-swarm. Each client
 * gets a link, never a copy: copies drift and edits stop arriving.
 *
 * A client is only touched when its config directory already exists. Running
 * this twice changes nothing.
 *
 * Usage: node scripts/install-skill.mjs [--dry-run]
 */
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";

const realpath = (path) => (realpathSync.native ? realpathSync.native(path) : realpathSync(path));
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(here, "..");
const skillName = "aegis-swarm";
const source = join(projectRoot, "skills", skillName);
const central = join(homedir(), ".agents", "skills");
const centralTarget = join(central, skillName);

const dryRun = process.argv.includes("--dry-run");

const home = process.env.USERPROFILE ?? homedir();
const local = process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");

const clients = [
  { name: "opencode", dir: join(home, ".config", "opencode") },
  { name: "commandcode", dir: join(home, ".commandcode") },
  { name: "hermes", dir: join(local, "hermes") },
  { name: "agy", dir: join(home, ".gemini", "antigravity-cli") },
  { name: "antigravity", dir: join(home, ".gemini", "antigravity") },
  { name: "antigravity-ide", dir: join(home, ".gemini", "antigravity-ide") },
  { name: "gemini", dir: join(home, ".gemini") },
  { name: "codex", dir: join(home, ".codex") },
  { name: "claude", dir: join(home, ".claude") },
  { name: "cursor", dir: join(home, ".cursor") },
  { name: "goose", dir: join(home, ".config", "goose") },
  { name: "crush", dir: join(home, ".config", "crush") },
  { name: "kilo", dir: join(home, ".config", "kilo") },
  { name: "devin", dir: join(home, ".config", "devin") },
];

const report = [];
const say = (action, detail) => {
  report.push({ action, detail });
  console.log(`${action.padEnd(10)} ${detail}`);
};

function linkTarget(target, link) {
  if (dryRun) return true;
  try {
    symlinkSync(target, link, "junction");
    return true;
  } catch {
    try {
      symlinkSync(target, link, "dir");
      return true;
    } catch {
      return false;
    }
  }
}

function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const sourcePath = join(from, entry.name);
    const targetPath = join(to, entry.name);
    if (entry.isDirectory()) copyTree(sourcePath, targetPath);
    else copyFileSync(sourcePath, targetPath);
  }
}

/** Byte-compare two directory trees, ignoring nothing. */
function sameTree(a, b) {
  let left;
  let right;
  try {
    left = readdirSync(a, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name));
    right = readdirSync(b, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name));
  } catch {
    return false;
  }
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i++) {
    if (left[i].name !== right[i].name) return false;
    if (left[i].isDirectory() !== right[i].isDirectory()) return false;
    const nextA = join(a, left[i].name);
    const nextB = join(b, right[i].name);
    if (left[i].isDirectory()) {
      if (!sameTree(nextA, nextB)) return false;
    } else if (!readFileSync(nextA).equals(readFileSync(nextB))) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------- canonical

if (!existsSync(join(source, "SKILL.md"))) {
  console.error(`no SKILL.md in ${source}`);
  process.exit(1);
}

/** True when `path` already resolves to the canonical copy in ~/.agents. */
function isSameAsCanonical(path) {
  try {
    return resolve(realpath(path)) === resolve(realpath(centralTarget));
  } catch {
    return false;
  }
}

if (existsSync(centralTarget)) {
  // The canonical copy is a real directory, so it does not follow repo edits on
  // its own. Sync it when the content differs; the client links pick it up.
  if (sameTree(source, centralTarget)) {
    say("present", centralTarget);
  } else {
    say("update", `${centralTarget} (content changed)`);
    if (!dryRun) {
      rmSync(centralTarget, { recursive: true, force: true });
      copyTree(source, centralTarget);
    }
  }
} else {
  say("create", centralTarget);
  if (!dryRun) copyTree(source, centralTarget);
}

// ---------------------------------------------------------------- clients

for (const client of clients) {
  if (!existsSync(client.dir)) {
    say("skip", `${client.name} (not installed)`);
    continue;
  }

  const skillsDir = join(client.dir, "skills");
  const link = join(skillsDir, skillName);

  if (!existsSync(skillsDir)) {
    if (dryRun) {
      say("mkdir", skillsDir);
    } else {
      mkdirSync(skillsDir, { recursive: true });
      say("mkdir", skillsDir);
    }
  }

  if (existsSync(link) || isLink(link)) {
    const isLinkEntry = isLink(link);
    if (isLinkEntry && isSameAsCanonical(link)) {
      say("present", link);
      continue;
    }
    if (!isLinkEntry) {
      // A real directory that shadows the link would silently stop receiving
      // edits; replace it with a link to the canonical copy.
      say("replace", `${link} (was a copy)`);
      if (!dryRun) {
        rmSync(link, { recursive: true, force: true });
        if (!linkTarget(centralTarget, link)) copyTree(centralTarget, link);
      }
      continue;
    }
    say("relink", link);
    if (!dryRun) {
      rmSync(link, { force: true });
      if (!linkTarget(centralTarget, link)) copyTree(centralTarget, link);
    }
    continue;
  }

  say("link", `${link} -> ${centralTarget}`);
  if (!dryRun && !linkTarget(centralTarget, link)) {
    say("copy", `${centralTarget} -> ${link} (no symlink privilege)`);
    copyTree(centralTarget, link);
  }
}

function isLink(path) {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- verify

console.log("\nverification:");
let failures = 0;
for (const client of clients) {
  if (!existsSync(client.dir)) continue;
  const skillFile = join(client.dir, "skills", skillName, "SKILL.md");
  const ok = existsSync(skillFile);
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${client.name}`);
}
const centralOk = existsSync(join(centralTarget, "SKILL.md"));
console.log(`${centralOk ? "ok  " : "FAIL"} canonical`);
if (!centralOk) failures++;

if (dryRun) console.log("\n(dry run: nothing was written)");
process.exit(failures === 0 ? 0 : 1);
