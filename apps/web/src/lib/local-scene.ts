import type { SceneElement, SceneFile } from "@qqdraw/shared";

/**
 * The local-only board's storage.
 *
 * Two stores, because the two things have different sizes. Elements are a few
 * hundred kilobytes of JSON and belong in `localStorage`, where a read is
 * synchronous and a write is cheap. Images are data URLs that can be megabytes
 * each, which is IndexedDB's job: `localStorage`'s ~5 MB quota is one pasted
 * screenshot, and a quota error there is silent data loss on the next reload.
 *
 * Nothing here talks to a server. That is the whole mode: a board that exists in
 * this browser and nowhere else — until the reader asks for it to be kept, at
 * which point `claimLocalBoard` names the cloud board that should receive it.
 */

const ELEMENTS_KEY = "qqdraw.local.elements.v1";
const CLAIM_KEY = "qqdraw.local.claim.v1";
const DB_NAME = "qqdraw-local";
const DB_VERSION = 1;
const FILE_STORE = "files";

/** `null` on the server, and in a browser that refuses storage outright. */
function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLocalElements(): SceneElement[] {
  const store = storage();
  if (!store) return [];

  try {
    const raw = store.getItem(ELEMENTS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SceneElement[]) : [];
  } catch {
    // A half-written value is not worth a broken board: start empty instead.
    return [];
  }
}

export function saveLocalElements(elements: readonly SceneElement[]): void {
  const store = storage();
  if (!store) return;

  try {
    // Tombstones are dropped: there is no peer here to tell about a deletion,
    // and keeping them would grow the scene with every stroke ever undone.
    store.setItem(
      ELEMENTS_KEY,
      JSON.stringify(elements.filter((element) => !element.isDeleted)),
    );
  } catch {
    // Over quota. The canvas still has the work; only a reload would lose it,
    // and saying so in the console beats throwing during a pointer event.
    console.warn("[local] this browser could not store the board");
  }
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);

  return new Promise((resolve) => {
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, DB_VERSION);
    } catch {
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        db.createObjectStore(FILE_STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export async function readLocalFiles(): Promise<SceneFile[]> {
  const db = await openDb();
  if (!db) return [];

  return new Promise((resolve) => {
    const request = db.transaction(FILE_STORE, "readonly").objectStore(FILE_STORE).getAll();
    request.onsuccess = () => {
      resolve((request.result ?? []) as SceneFile[]);
      db.close();
    };
    request.onerror = () => {
      resolve([]);
      db.close();
    };
  });
}

export async function saveLocalFiles(files: readonly SceneFile[]): Promise<void> {
  if (files.length === 0) return;

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    const transaction = db.transaction(FILE_STORE, "readwrite");
    const store = transaction.objectStore(FILE_STORE);
    for (const file of files) store.put(file);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  });
  db.close();
}

/** Wipes this browser's board. Used when the scene is claimed by an account. */
export async function clearLocalBoard(): Promise<void> {
  storage()?.removeItem(ELEMENTS_KEY);

  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    const transaction = db.transaction(FILE_STORE, "readwrite");
    transaction.objectStore(FILE_STORE).clear();
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  });
  db.close();
}

/**
 * Names the cloud board that owes its first scene to this browser.
 *
 * The scene stays where it is; only the name is written, so signing in does not
 * mean uploading a drawing twice. The board screen takes the marker once, on
 * its first welcome, which is the earliest moment the room accepts elements.
 */
export function claimLocalBoard(boardId: string): void {
  storage()?.setItem(CLAIM_KEY, boardId);
}

/** One-shot: true only the first time it is asked for this board. */
export function takeClaim(boardId: string): boolean {
  const store = storage();
  if (!store) return false;
  if (store.getItem(CLAIM_KEY) !== boardId) return false;
  store.removeItem(CLAIM_KEY);
  return true;
}
