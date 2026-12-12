import type { BoardMeta } from "@qqdraw/shared";
import { MAX_BOARD_TITLE_LENGTH } from "@qqdraw/shared";
import type { BoardRow } from "../db/schema.ts";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

export function toMeta(
  row: Pick<
    BoardRow,
    "id" | "title" | "visibility" | "ownerId" | "createdAt" | "updatedAt"
  >,
): BoardMeta {
  return {
    id: row.id,
    title: row.title,
    visibility: row.visibility,
    ownerId: row.ownerId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function normalizeTitle(title: string | undefined): string {
  const trimmed = (title ?? "").trim().slice(0, MAX_BOARD_TITLE_LENGTH);
  return trimmed.length > 0 ? trimmed : "Untitled board";
}
