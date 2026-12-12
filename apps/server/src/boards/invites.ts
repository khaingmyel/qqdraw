import type { PendingInvite } from "@qqdraw/shared";
import { and, desc, eq, gt } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { hashToken } from "../auth/session.ts";
import { db } from "../db/index.ts";
import { boardInvites, boards } from "../db/schema.ts";
import { env } from "../env.ts";
import { addBoardMember, isBoardBanned } from "./members.ts";
import { isUuid } from "./shared.ts";

// --- Invitations ------------------------------------------------------

function inviteTtlMs(): number {
  return env.inviteTtlDays * 24 * 60 * 60 * 1000;
}

export async function listBoardInvites(
  boardId: string,
): Promise<PendingInvite[]> {
  if (!isUuid(boardId)) return [];

  const rows = await db
    .select({
      id: boardInvites.id,
      email: boardInvites.email,
      createdAt: boardInvites.createdAt,
      expiresAt: boardInvites.expiresAt,
    })
    .from(boardInvites)
    .where(
      and(eq(boardInvites.boardId, boardId), gt(boardInvites.expiresAt, new Date())),
    )
    .orderBy(desc(boardInvites.createdAt));

  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

/**
 * Creates (or replaces) the pending invitation for one address.
 *
 * One live link per address: re-inviting overwrites the row, so an old email
 * cannot be used after a new one is sent. `createdAt` is reset with it, because
 * the row now represents the new link.
 */
export async function createBoardInvite(input: {
  boardId: string;
  email: string;
  invitedBy: string;
}): Promise<{ token: string; expiresAt: string }> {
  const email = input.email.trim().toLowerCase();
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + inviteTtlMs());

  await db
    .insert(boardInvites)
    .values({
      boardId: input.boardId,
      email,
      tokenHash: hashToken(token),
      invitedBy: input.invitedBy,
      expiresAt,
    })
    .onConflictDoUpdate({
      target: [boardInvites.boardId, boardInvites.email],
      set: {
        tokenHash: hashToken(token),
        invitedBy: input.invitedBy,
        createdAt: new Date(),
        expiresAt,
      },
    });

  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeBoardInvite(
  boardId: string,
  inviteId: string,
): Promise<boolean> {
  if (!isUuid(boardId) || !isUuid(inviteId)) return false;

  const rows = await db
    .delete(boardInvites)
    .where(
      and(eq(boardInvites.boardId, boardId), eq(boardInvites.id, inviteId)),
    )
    .returning({ id: boardInvites.id });

  return rows.length > 0;
}

/** A live invitation, or `null` for unknown, used and expired alike. */
export async function findBoardInvite(token: string): Promise<{
  id: string;
  boardId: string;
  boardTitle: string;
  email: string;
  expiresAt: string;
} | null> {
  if (token.length === 0) return null;

  const [row] = await db
    .select({
      id: boardInvites.id,
      boardId: boardInvites.boardId,
      boardTitle: boards.title,
      email: boardInvites.email,
      expiresAt: boardInvites.expiresAt,
    })
    .from(boardInvites)
    .innerJoin(boards, eq(boards.id, boardInvites.boardId))
    .where(eq(boardInvites.tokenHash, hashToken(token)));

  if (!row) return null;
  if (row.expiresAt.getTime() <= Date.now()) return null;

  return {
    id: row.id,
    boardId: row.boardId,
    boardTitle: row.boardTitle,
    email: row.email,
    expiresAt: row.expiresAt.toISOString(),
  };
}

export type AcceptInviteResult =
  | { ok: true; boardId: string }
  | { ok: false; reason: "invalid" | "email" | "banned" };

/**
 * Redeems a link for one account.
 *
 * The address has to match: an invitation grants access to an email, and
 * otherwise a forwarded link would be a grant to whoever received it. Accepting
 * deletes the row, so a link works once — the membership row is the durable
 * thing afterwards.
 */
export async function acceptBoardInvite(
  token: string,
  user: { id: string; email: string },
): Promise<AcceptInviteResult> {
  const invite = await findBoardInvite(token);
  if (!invite) return { ok: false, reason: "invalid" };

  if (invite.email !== user.email.trim().toLowerCase()) {
    return { ok: false, reason: "email" };
  }

  if (await isBoardBanned(invite.boardId, user.id)) {
    return { ok: false, reason: "banned" };
  }

  await addBoardMember(invite.boardId, user.id);
  await db.delete(boardInvites).where(eq(boardInvites.id, invite.id));

  return { ok: true, boardId: invite.boardId };
}
