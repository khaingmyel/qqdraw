import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFileStore } from "./store.ts";

const directories: string[] = [];

async function store() {
  const dir = await mkdtemp(join(tmpdir(), "qqdraw-files-"));
  directories.push(dir);
  return { dir, files: createFileStore(dir) };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe("file store", () => {
  test("returns the bytes it was given", async () => {
    const { files } = await store();
    const bytes = new Uint8Array([1, 2, 3, 4]);

    const blob = await files.put(bytes);

    expect([...(await files.read(blob.sha256))!]).toEqual([1, 2, 3, 4]);
    expect(blob.sizeBytes).toBe(4);
  });

  test("names a blob after its content, so equal bytes cost one file", async () => {
    const { dir, files } = await store();

    const first = await files.put(new Uint8Array([9, 9, 9]));
    const second = await files.put(new Uint8Array([9, 9, 9]));

    expect(second.sha256).toBe(first.sha256);

    const buckets = await readdir(dir);
    expect(buckets).toHaveLength(1);
    expect(await readdir(join(dir, buckets[0]!))).toHaveLength(1);
  });

  test("different bytes are different blobs", async () => {
    const { files } = await store();

    const first = await files.put(new Uint8Array([1]));
    const second = await files.put(new Uint8Array([2]));

    expect(second.sha256).not.toBe(first.sha256);
  });

  test("never leaves a temporary file behind", async () => {
    const { dir, files } = await store();

    const blob = await files.put(new Uint8Array([5, 5]));

    const bucket = join(dir, blob.sha256.slice(0, 2));
    expect(await readdir(bucket)).toEqual([blob.sha256]);
  });

  test("refuses a name that is not a digest, so a row cannot escape the store", async () => {
    const { files } = await store();

    expect(await files.read("../../etc/passwd")).toBeNull();
    expect(await files.has("../escape")).toBe(false);
    expect(await files.read("A".repeat(64))).toBeNull();
  });

  test("a missing blob reads as absent, and removing it is not an error", async () => {
    const { files } = await store();
    const blob = await files.put(new Uint8Array([7]));

    await files.remove(blob.sha256);
    await files.remove(blob.sha256);

    expect(await files.has(blob.sha256)).toBe(false);
    expect(await files.read(blob.sha256)).toBeNull();
  });

  test("lists what is on disk with its size", async () => {
    const { files } = await store();
    await files.put(new Uint8Array([1, 1, 1]));
    await files.put(new Uint8Array([2, 2]));

    const listed = await files.list();

    expect(listed).toHaveLength(2);
    expect(listed.map((blob) => blob.sizeBytes).sort()).toEqual([2, 3]);
    expect(listed.every((blob) => blob.modifiedAt > 0)).toBe(true);
    expect((await stat(files.dir)).isDirectory()).toBe(true);
  });
});
