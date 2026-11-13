/**
 * Content-addressed storage for uploaded bytes.
 *
 * A blob is named by the SHA-256 of its contents, in a two-character bucket
 * directory so a single directory never holds every image. Two things follow
 * from that name: the same picture uploaded twice costs one file (and two
 * `board_files` rows can point at it), and an orphan is trivially detectable —
 * any blob no row names is garbage.
 *
 * Writes land under a temporary name and are renamed into place, because a
 * blob's name is its content: a reader must never see a short file under a full
 * name. A rename of identical bytes onto an existing blob is harmless.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

export type Blob = { sha256: string; sizeBytes: number };

export type FileStore = {
  readonly dir: string;
  put(bytes: Uint8Array): Promise<Blob>;
  read(sha256: string): Promise<Uint8Array | null>;
  has(sha256: string): Promise<boolean>;
  /** Removes a blob. Missing is success: the goal state is "not there". */
  remove(sha256: string): Promise<void>;
  /** Every blob currently on disk, for the reaper. */
  list(): Promise<(Blob & { modifiedAt: number })[]>;
};

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Whether a string could name a blob. Checked before it reaches the filesystem,
 * because the name arrives from a database row and a future caller might not be
 * as careful as this one.
 */
export function isSha256(value: string): boolean {
  return SHA256.test(value);
}

export function createFileStore(dir: string): FileStore {
  const pathFor = (sha256: string) => join(dir, sha256.slice(0, 2), sha256);

  return {
    dir,

    async put(bytes) {
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const path = pathFor(sha256);

      const existing = await stat(path).catch(() => null);
      if (existing) return { sha256, sizeBytes: existing.size };

      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.${randomUUID()}.tmp`;
      await writeFile(temporary, bytes);
      await rename(temporary, path);

      return { sha256, sizeBytes: bytes.byteLength };
    },

    async read(sha256) {
      if (!isSha256(sha256)) return null;
      try {
        return new Uint8Array(await readFile(pathFor(sha256)));
      } catch {
        return null;
      }
    },

    async has(sha256) {
      if (!isSha256(sha256)) return false;
      return stat(pathFor(sha256)).then(
        () => true,
        () => false,
      );
    },

    async remove(sha256) {
      if (!isSha256(sha256)) return;
      const path = pathFor(sha256);
      await rm(path, { force: true });
      // A bucket exists only to hold its blobs; empty, it is clutter in every
      // listing of the store. Failure means it still has siblings, which is fine.
      await rmdir(dirname(path)).catch(() => {});
    },

    async list() {
      const buckets = await readdir(dir).catch(() => []);
      const blobs: (Blob & { modifiedAt: number })[] = [];

      for (const bucket of buckets) {
        if (!/^[0-9a-f]{2}$/.test(bucket)) continue;
        const names = await readdir(join(dir, bucket)).catch(() => []);

        for (const name of names) {
          if (!isSha256(name)) continue;
          const info = await stat(join(dir, bucket, name)).catch(() => null);
          if (info) {
            blobs.push({
              sha256: name,
              sizeBytes: info.size,
              modifiedAt: info.mtimeMs,
            });
          }
        }
      }

      return blobs;
    },
  };
}
