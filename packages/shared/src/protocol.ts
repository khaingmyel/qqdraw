import type { SceneElement, SceneFile } from "./scene";

export const MAX_BOARD_TITLE_LENGTH = 120;
export const MAX_NAME_LENGTH = 48;
export const MAX_ELEMENTS_PER_MESSAGE = 5000;
export const MAX_FILES_PER_MESSAGE = 16;
export const MAX_SELECTED_IDS = 1000;

export type Peer = {
  userId: string;
  name: string;
  joinedAt: number;
};

export type PointerPosition = { x: number; y: number };

export type PresenceState = {
  pointer: PointerPosition | null;
  button: "up" | "down";
  selectedElementIds: string[];
};

/**
 * Presence belongs to a **connection**, not to a user.
 *
 * Two tabs of one browser share a user id, and each of them deserves its own
 * cursor. Keying presence by `socketId` (the server's connection id) is what
 * makes that possible; `userId` stays on the entry so the client can still
 * resolve a name and the identity colour.
 */
export type PresenceEntry = PresenceState & {
  socketId: string;
  userId: string;
};

export type BoardMeta = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
};

export type BoardListItem = BoardMeta & {
  elementCount: number;
};

/* -------------------------------------------------------------------------- */
/*                                 client → server                            */
/* -------------------------------------------------------------------------- */

export type ClientMessage =
  | { t: "hello"; boardId: string; user: { userId: string; name: string } }
  | { t: "elements"; elements: SceneElement[] }
  | { t: "files"; files: SceneFile[] }
  | ({ t: "presence" } & PresenceState)
  | { t: "ping" };

/* -------------------------------------------------------------------------- */
/*                                 server → client                            */
/* -------------------------------------------------------------------------- */

export type ServerMessage =
  | {
      t: "welcome";
      board: { id: string; title: string };
      self: Peer & { socketId: string };
      elements: SceneElement[];
      files: SceneFile[];
      peers: Peer[];
      /** Keyed by socket id, so every connection is a cursor. */
      presence: Record<string, PresenceEntry>;
    }
  | { t: "elements"; elements: SceneElement[]; from: string }
  | { t: "files"; files: SceneFile[]; from: string }
  | ({ t: "presence"; socketId: string; userId: string } & PresenceState)
  | { t: "peer-joined"; peer: Peer; socketId: string }
  | { t: "peer-left"; userId: string; socketId: string }
  | { t: "error"; code: string; message: string }
  | { t: "pong" };

/* -------------------------------------------------------------------------- */
/*                                 validation                                 */
/* -------------------------------------------------------------------------- */

export type ParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isShortString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function parseSceneElement(value: unknown): SceneElement | null {
  if (!isRecord(value)) return null;
  if (!isShortString(value.id, 256)) return null;
  if (!isShortString(value.type, 64)) return null;
  if (!isFiniteNumber(value.version)) return null;
  if (!isFiniteNumber(value.versionNonce)) return null;

  return {
    ...value,
    id: value.id,
    type: value.type,
    version: value.version,
    versionNonce: value.versionNonce,
    index: typeof value.index === "string" ? value.index : null,
    isDeleted: value.isDeleted === true,
  };
}

function parseSceneFile(value: unknown): SceneFile | null {
  if (!isRecord(value)) return null;
  if (!isShortString(value.id, 256)) return null;
  if (!isShortString(value.mimeType, 128)) return null;
  if (!isShortString(value.dataURL, 32 * 1024 * 1024)) return null;
  if (!value.dataURL.startsWith("data:")) return null;

  return {
    id: value.id,
    mimeType: value.mimeType,
    dataURL: value.dataURL,
    created: isFiniteNumber(value.created) ? value.created : Date.now(),
    version: isFiniteNumber(value.version) ? value.version : undefined,
  };
}

function parsePresence(value: Record<string, unknown>): PresenceState {
  const pointer = isRecord(value.pointer)
    ? {
        x: isFiniteNumber(value.pointer.x) ? value.pointer.x : 0,
        y: isFiniteNumber(value.pointer.y) ? value.pointer.y : 0,
      }
    : null;

  const selectedElementIds = Array.isArray(value.selectedElementIds)
    ? value.selectedElementIds
        .filter((id): id is string => typeof id === "string")
        .slice(0, MAX_SELECTED_IDS)
    : [];

  return {
    pointer,
    button: value.button === "down" ? "down" : "up",
    selectedElementIds,
  };
}

/**
 * Validates an untrusted WebSocket payload. Runtimes disagree on whether a
 * text frame arrives as a string (raw Bun) or an already-parsed object
 * (Elysia runs `JSON.parse` on `{`/`[` payloads), so both are accepted.
 * Returns a discriminated result so callers can reply with a protocol error
 * instead of dropping the connection.
 */
export function parseClientMessage(raw: unknown): ParseResult<ClientMessage> {
  let payload: unknown = raw;

  if (typeof raw === "string") {
    try {
      payload = JSON.parse(raw);
    } catch {
      return { ok: false, error: "Invalid JSON" };
    }
  } else if (raw instanceof Uint8Array) {
    try {
      payload = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      return { ok: false, error: "Invalid JSON" };
    }
  }

  if (!isRecord(payload) || typeof payload.t !== "string") {
    return { ok: false, error: "Missing message type" };
  }

  switch (payload.t) {
    case "hello": {
      const user = payload.user;
      if (!isShortString(payload.boardId, 128)) {
        return { ok: false, error: "Invalid boardId" };
      }
      if (!isRecord(user)) {
        return { ok: false, error: "Invalid user" };
      }
      if (!isShortString(user.userId, 128)) {
        return { ok: false, error: "Invalid userId" };
      }
      if (!isShortString(user.name, MAX_NAME_LENGTH)) {
        return { ok: false, error: "Invalid name" };
      }
      return {
        ok: true,
        value: {
          t: "hello",
          boardId: payload.boardId,
          user: { userId: user.userId, name: user.name },
        },
      };
    }

    case "elements": {
      if (!Array.isArray(payload.elements)) {
        return { ok: false, error: "elements must be an array" };
      }
      if (payload.elements.length > MAX_ELEMENTS_PER_MESSAGE) {
        return { ok: false, error: "Too many elements in one message" };
      }

      const elements: SceneElement[] = [];
      for (const element of payload.elements) {
        const parsed = parseSceneElement(element);
        if (!parsed) return { ok: false, error: "Invalid element" };
        elements.push(parsed);
      }

      return { ok: true, value: { t: "elements", elements } };
    }

    case "files": {
      if (!Array.isArray(payload.files)) {
        return { ok: false, error: "files must be an array" };
      }
      if (payload.files.length > MAX_FILES_PER_MESSAGE) {
        return { ok: false, error: "Too many files in one message" };
      }

      const files: SceneFile[] = [];
      for (const file of payload.files) {
        const parsed = parseSceneFile(file);
        if (!parsed) return { ok: false, error: "Invalid file" };
        files.push(parsed);
      }

      return { ok: true, value: { t: "files", files } };
    }

    case "presence": {
      return { ok: true, value: { t: "presence", ...parsePresence(payload) } };
    }

    case "ping": {
      return { ok: true, value: { t: "ping" } };
    }

    default:
      return { ok: false, error: `Unknown message type: ${payload.t}` };
  }
}
