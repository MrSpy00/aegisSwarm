/**
 * Concurrency primitives: a FIFO limiter honouring a global cap plus per-provider
 * caps, and deadline-aware racing.
 *
 * The limiter is the only thing standing between a large batch and a provider
 * rate-limit ban, so its invariants are covered by tests in test/limiter.test.js.
 */

/** Parse "provider/model" or "provider/model#variant" into a Model.Ref shape. */
export function parseModel(reference) {
  if (!reference || typeof reference !== "string") return undefined;
  const hash = reference.indexOf("#");
  const variant = hash > 0 ? reference.slice(hash + 1) : undefined;
  const body = hash > 0 ? reference.slice(0, hash) : reference;
  const slash = body.indexOf("/");
  if (slash < 1 || slash === body.length - 1) return undefined;
  const ref = { providerID: body.slice(0, slash), id: body.slice(slash + 1) };
  if (variant) ref.variant = variant;
  return ref;
}

/** Render a Model.Ref back to a stable "provider/model" string. */
export function formatModel(model) {
  if (!model?.providerID || !model?.id) return null;
  return `${model.providerID}/${model.id}`;
}

/**
 * Build a limiter.
 *
 * @param {number} globalCap maximum simultaneous jobs
 * @param {Record<string, number>} providerCaps per-provider ceilings
 * @param {() => void} [onChange] called whenever a job starts or finishes
 */
export function makeLimiter(globalCap, providerCaps = {}, onChange) {
  const cap = Math.max(1, Math.floor(globalCap) || 1);
  const perProvider = new Map();
  const waiting = [];
  let active = 0;

  const providerOf = (model) => model?.providerID ?? "unknown";

  const providerCap = (provider) => {
    const value = providerCaps?.[provider];
    return typeof value === "number" && value > 0 ? value : Infinity;
  };

  const canRun = (model) => {
    if (active >= cap) return false;
    const provider = providerOf(model);
    if ((perProvider.get(provider) ?? 0) >= providerCap(provider)) return false;
    return true;
  };

  const pump = () => {
    // Scan the whole queue so a head blocked by a provider cap never stalls
    // jobs queued behind it.
    for (let i = 0; i < waiting.length; ) {
      const job = waiting[i];
      if (!canRun(job.model)) {
        i++;
        continue;
      }
      waiting.splice(i, 1);
      active++;
      const provider = providerOf(job.model);
      perProvider.set(provider, (perProvider.get(provider) ?? 0) + 1);
      onChange?.();

      job
        .run()
        .then(job.resolve, job.reject)
        .finally(() => {
          active--;
          perProvider.set(provider, Math.max(0, (perProvider.get(provider) ?? 1) - 1));
          onChange?.();
          pump();
        });
    }
  };

  const limit = (model, run) =>
    new Promise((resolve, reject) => {
      waiting.push({ model, run, resolve, reject });
      pump();
    });

  limit.stats = () => ({
    active,
    queued: waiting.length,
    cap,
    perProvider: Object.fromEntries(perProvider),
  });

  /** Drop queued jobs and reject their promises; running jobs are untouched. */
  limit.drain = (reason = new Error("limiter drained")) => {
    const dropped = waiting.splice(0, waiting.length);
    for (const job of dropped) job.reject(reason);
    return dropped.length;
  };

  return limit;
}

/** Reject when `promise` settles after `ms`, or when `signal` aborts. */
export function withDeadline(promise, ms, label, signal) {
  if (!Number.isFinite(ms) || ms <= 0) return promise;

  // No unref: the deadline timer is itself awaited work. Unref'd, a process
  // whose only pending handle is this timer exits instead of timing out.
  let timer;
  const guards = [
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timeout after ${ms}ms: ${label}`)), ms);
    }),
  ];

  if (signal) {
    guards.push(
      new Promise((_, reject) => {
        if (signal.aborted) return reject(new Error(`aborted: ${label}`));
        signal.addEventListener("abort", () => reject(new Error(`aborted: ${label}`)), { once: true });
      }),
    );
  }

  return Promise.race([promise, ...guards]).finally(() => clearTimeout(timer));
}

/** Sleep that resolves early when the signal aborts. Already aborted means no wait. */
export function delay(ms, signal) {
  if (signal?.aborted) return Promise.resolve();
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    // No unref for the same reason as withDeadline: this timer is the awaited work.
    const timer = setTimeout(done, ms);
    function done() {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });
}

/** True when the error looks worth retrying: transient transport or upstream 5xx/429. */
export function isRetryable(error) {
  const text = String(error?.message ?? error ?? "").toLowerCase();
  if (!text) return false;
  // A wall-clock deadline is a verdict on task size, not a transient fault;
  // retrying the same budget only doubles the wait.
  if (/^timeout after \d+ms\b/.test(text)) return false;
  if (/\b(timeout|timed out|etimedout|econnreset|econnrefused|epipe|socket hang up|network|fetch failed|aborted)\b/.test(text)) {
    return true;
  }
  if (/\b(429|500|502|503|504|rate.?limit|overloaded|too many requests|capacity)\b/.test(text)) return true;
  // Auth, quota and "model not in plan" failures are permanent for this run.
  if (/\b(401|403|402|404|invalid.?api.?key|not.?in.?plan|insufficient|quota|unauthorized)\b/.test(text)) return false;
  return false;
}
