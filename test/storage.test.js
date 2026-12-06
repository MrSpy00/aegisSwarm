import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, rmSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeFileStorage } from "../src/mcp/server.js";

function tempFile() {
  const dir = join(tmpdir(), `aegis-store-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  mkdirSync(dir, { recursive: true });
  return { dir, file: join(dir, "batches.json") };
}

test("file storage round-trips a record", async () => {
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    await storage.set("batch:a", { id: "a", finishedAt: 1 });
    assert.deepEqual(await storage.get("batch:a"), { id: "a", finishedAt: 1 });
    await storage.remove("batch:a");
    assert.equal(await storage.get("batch:a"), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("file storage survives a missing and a corrupt file", async () => {
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    assert.equal(await storage.get("batch:x"), undefined, "a missing file reads as empty");
    writeFileSync(file, "{ truncated", "utf8");
    assert.equal(await storage.get("batch:x"), undefined, "a corrupt file reads as empty");
    // A write after corruption must still work rather than throw.
    await storage.set("batch:y", { id: "y" });
    assert.deepEqual(await storage.get("batch:y"), { id: "y" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("file storage scan pages with a next cursor", async () => {
  // The engine follows `next` until it runs out. Without a cursor the scan
  // stopped at the first page, so listing and pruning went blind past it.
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    for (let i = 0; i < 25; i++) {
      await storage.set(`batch:${String(i).padStart(3, "0")}`, { id: String(i), finishedAt: i });
    }

    const first = await storage.scan({ prefix: "batch:", limit: 10 });
    assert.equal(first.entries.length, 10);
    assert.equal(typeof first.next, "string", "a full page must offer a cursor");

    const seen = [...first.entries];
    let cursor = first.next;
    let pages = 1;
    while (cursor) {
      const page = await storage.scan({ prefix: "batch:", limit: 10, after: cursor });
      seen.push(...page.entries);
      cursor = page.next;
      pages++;
    }

    assert.equal(seen.length, 25, "every record is reachable through the cursor");
    assert.equal(pages, 3);
    assert.equal(new Set(seen.map((e) => e.key)).size, 25, "no record is returned twice");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the last page reports no cursor", async () => {
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    await storage.set("batch:a", { id: "a" });
    const page = await storage.scan({ prefix: "batch:", limit: 10 });
    assert.equal(page.entries.length, 1);
    assert.equal(page.next, undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a write leaves no temporary file behind", async () => {
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    await storage.set("batch:a", { id: "a" });
    const leftovers = readdirSync(dir).filter((name) => name.endsWith(".tmp"));
    assert.deepEqual(leftovers, [], "the rename must consume the temporary file");
    assert.ok(JSON.parse(readFileSync(file, "utf8"))["batch:a"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("batch keys are scoped by prefix", async () => {
  const { dir, file } = tempFile();
  try {
    const storage = makeFileStorage(file);
    await storage.set("batch:a", { id: "a" });
    await storage.set("other:b", { id: "b" });
    const page = await storage.scan({ prefix: "batch:", limit: 10 });
    assert.deepEqual(page.entries.map((e) => e.key), ["batch:a"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
