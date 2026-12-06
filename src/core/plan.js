/**
 * Plan construction: prompt the planner, parse its reply defensively, validate
 * every subtask, and detect file-ownership overlap before anything runs.
 *
 * The parser is deliberately forgiving about the wrapper text (code fences,
 * a sentence before the JSON) and strict about the contents.
 */

const MAX_TITLE = 80;
const MAX_PROMPT = 20_000;

/** Pull the first JSON array out of an arbitrary model reply. */
export function extractJsonArray(text) {
  if (typeof text !== "string") return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : text;

  const start = source.indexOf("[");
  if (start < 0) return null;

  // Scan for the bracket that closes the array, ignoring brackets inside strings.
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(source.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

/** Normalize one raw subtask against the allowed roles. */
export function normalizeTask(raw, index, allowedRoles, fallbackRole) {
  if (!raw || typeof raw !== "object") return null;

  const prompt = typeof raw.prompt === "string" ? raw.prompt.trim() : "";
  if (!prompt) return null;

  const role = allowedRoles.includes(raw.role) ? raw.role : fallbackRole ?? allowedRoles[0];
  if (!role) return null;

  const files = Array.isArray(raw.files)
    ? [...new Set(raw.files.filter((f) => typeof f === "string" && f.trim()).map((f) => normalizePath(f)))]
    : [];

  return {
    role,
    title: String(raw.title ?? `task ${index + 1}`).trim().slice(0, MAX_TITLE) || `task ${index + 1}`,
    prompt: prompt.slice(0, MAX_PROMPT),
    files,
    model: typeof raw.model === "string" && raw.model.includes("/") ? raw.model : undefined,
  };
}

/** Make path comparison stable across separators and leading "./". */
export function normalizePath(path) {
  return String(path)
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/+/g, "/")
    .trim();
}

/**
 * Find files claimed by more than one subtask.
 * Directories (trailing "/" or a path that prefixes another) conflict too,
 * because a worker writing `src/` and another writing `src/a.js` collide.
 */
export function findFileConflicts(tasks) {
  const owners = new Map();

  for (const task of tasks) {
    for (const file of task.files ?? []) {
      if (!owners.has(file)) owners.set(file, []);
      owners.get(file).push(task);
    }
  }

  const conflicts = [];
  const seen = new Set();
  const entries = [...owners.entries()];

  for (let i = 0; i < entries.length; i++) {
    const [fileA, tasksA] = entries[i];
    for (let j = 0; j < entries.length; j++) {
      if (i === j) continue;
      const [fileB] = entries[j];
      const nested = fileB.startsWith(fileA.endsWith("/") ? fileA : `${fileA}/`);
      if (!nested) continue;
      const key = [fileA, fileB].sort().join("|");
      if (seen.has(key)) continue;
      seen.add(key);
      conflicts.push({
        file: fileA,
        overlapsWith: fileB,
        tasks: [...new Set([...tasksA, ...entries[j][1]].map((t) => t.title))],
      });
    }
    if (tasksA.length > 1) {
      conflicts.push({ file: fileA, overlapsWith: fileA, tasks: [...new Set(tasksA.map((t) => t.title))] });
    }
  }

  return conflicts;
}

/** Build the planner prompt. Kept short: the planner output is the only contract. */
export function plannerPrompt({ task, roles, maxTasks, enforceFileOwnership }) {
  const roleList = roles.map((r) => `"${r}"`).join(", ");
  return [
    "You are aegisSwarm's planner. Split the task below into independent subtasks that can run in parallel.",
    "",
    "Reply with a JSON array and nothing else. Each element:",
    '{ "role": one of [' + roleList + '],',
    '  "title": short label,',
    '  "files": array of repo-relative paths this subtask will create or edit,',
    '  "prompt": complete, self-contained instructions }',
    "",
    "Rules:",
    `- Between 1 and ${maxTasks} subtasks. Prefer the fewest that actually parallelize.`,
    "- Each prompt must stand alone: the worker never sees this conversation or the other subtasks.",
    "- State exact file paths and the expected result in every prompt.",
    enforceFileOwnership
      ? "- No file may appear in two subtasks. Split by file, never by concern that touches the same file."
      : "- Prefer disjoint files, but do not stall if that is impossible.",
    "- Do not invent requirements the task did not ask for.",
    "",
    "TASK:",
    task,
  ].join("\n");
}

/** A deterministic single-task plan, used when the planner is unavailable. */
export function fallbackPlan({ task, role }) {
  return [{ role, title: "task", prompt: task, files: [] }];
}

/**
 * Turn a planner reply into a validated plan.
 * Returns `{ tasks, conflicts }`; `tasks` is empty when nothing usable came back.
 */
export function parsePlan(reply, { roles, maxTasks, enforceFileOwnership }) {
  const raw = extractJsonArray(reply);
  if (!raw) return { tasks: [], conflicts: [], reason: "planner reply contained no JSON array" };

  const tasks = raw
    .map((item, index) => normalizeTask(item, index, roles, roles[0]))
    .filter(Boolean)
    .slice(0, maxTasks);

  if (tasks.length === 0) {
    return { tasks: [], conflicts: [], reason: "planner reply contained no usable subtask" };
  }

  const conflicts = enforceFileOwnership ? findFileConflicts(tasks) : [];
  return { tasks, conflicts, reason: null };
}
