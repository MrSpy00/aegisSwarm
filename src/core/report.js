/**
 * Message and session-state helpers shared by the plugin and MCP transports.
 */

/**
 * The assistant text of a session, tolerating the two shapes OpenCode has used.
 * Returns "" when the session produced no text at all.
 */
export function assistantText(messages) {
  const list = Array.isArray(messages) ? messages : (messages?.data ?? []);
  for (let i = list.length - 1; i >= 0; i--) {
    const message = list[i];
    const role = message?.role ?? message?.info?.role ?? message?.type;
    if (role !== "assistant") continue;

    const parts = message?.content ?? message?.parts ?? [];
    const text = (Array.isArray(parts) ? parts : [])
      .filter((part) => part && (part.type === "text" || typeof part.text === "string"))
      .map((part) => part.text ?? "")
      .join("\n")
      .trim();

    if (text) return { text, finish: message.finish ?? message?.info?.finish ?? null };
    if (message?.error) {
      return { text: "", finish: "error", error: message.error.message ?? String(message.error) };
    }
  }
  return { text: "", finish: null };
}

/** Text of the message matching an id, used by transports that know the id up front. */
export function messageText(messages, messageID) {
  const list = Array.isArray(messages) ? messages : (messages?.data ?? []);
  for (let i = list.length - 1; i >= 0; i--) {
    const message = list[i];
    if (messageID && message?.id !== messageID) continue;
    if (!messageID && (message?.role ?? message?.type) !== "assistant") continue;
    const parts = message?.content ?? message?.parts ?? [];
    const text = (Array.isArray(parts) ? parts : [])
      .filter((part) => part?.type === "text" || typeof part?.text === "string")
      .map((part) => part.text ?? "")
      .join("\n")
      .trim();
    if (text) return text;
  }
  return "";
}

/** Collect file paths touched by a session's diff, for the ownership report. */
export function diffFiles(diff) {
  const list = Array.isArray(diff) ? diff : (diff?.data ?? []);
  return list.map((entry) => entry?.file).filter(Boolean);
}

/**
 * Render a batch as markdown. Text is emitted verbatim: worker output is data,
 * so it is never re-interpreted or summarised here.
 */
export function renderBatch(batch, { maxCharsPerWorker = 6000 } = {}) {
  const lines = [];
  const duration = batch.finishedAt
    ? `${Math.round((batch.finishedAt - batch.startedAt) / 1000)}s`
    : "running";
  const ok = batch.tasks.filter((t) => t.status === "succeeded").length;
  const failed = batch.tasks.filter((t) => t.status === "failed").length;
  const cancelledCount = batch.tasks.filter((t) => t.status === "cancelled").length;

  lines.push(
    `aegisSwarm ${batch.id}: ${ok}/${batch.tasks.length} succeeded${
      failed ? `, ${failed} failed` : ""
    }${cancelledCount ? `, ${cancelledCount} cancelled` : ""} in ${duration}`,
  );
  if (batch.planSource) lines.push(`plan: ${batch.planSource}`);
  if (batch.status === "cancelled") {
    lines.push("", "CANCELLED: interrupted before the workers finished. Files a worker wrote before the interrupt may remain.");
  }
  if (batch.status === "blocked" && batch.conflicts?.length) {
    lines.push("", "BLOCKED: file ownership overlaps, nothing was run");
    for (const conflict of batch.conflicts) {
      lines.push(`  ${conflict.file}${conflict.overlapsWith !== conflict.file ? ` vs ${conflict.overlapsWith}` : ""} - ${conflict.tasks.join(", ")}`);
    }
    lines.push("", "Give each subtask disjoint files, or set enforceFileOwnership:false to override.");
  }
  lines.push("");

  batch.tasks.forEach((task, index) => {
    lines.push(`### ${index + 1}. [${task.role}] ${task.title}`);
    lines.push(`status: ${task.status}${task.attempts > 1 ? ` (${task.attempts} attempts)` : ""}`);
    if (task.sessionID) lines.push(`session: ${task.sessionID}`);
    if (task.worktree) lines.push(`worktree: ${task.worktree}`);
    if (task.diff?.length) lines.push(`files: ${task.diff.join(", ")}`);
    lines.push("");

    if (task.status === "cancelled") {
      lines.push("CANCELLED: interrupted before this worker finished.");
    } else if (task.error) {
      lines.push(`FAILED: ${task.error}`);
    } else if (task.text) {
      const body =
        task.text.length > maxCharsPerWorker
          ? `${task.text.slice(0, maxCharsPerWorker)}\n\n… truncated (${task.text.length} chars total)`
          : task.text;
      lines.push(body);
    } else {
      lines.push("(no output)");
    }

    if (task.notes?.length) {
      lines.push("");
      for (const note of task.notes) lines.push(`note: ${note}`);
    }
    lines.push("");
    if (index !== batch.tasks.length - 1) lines.push("---", "");
  });

  return lines.join("\n").trim();
}
