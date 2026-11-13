import { randomBytes } from "node:crypto";
import type { PlatformAdmin } from "@qqdraw/shared";
import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { platformAdminSessions, platformAdmins } from "../db/schema.ts";
import type { PlatformAdminRow } from "../db/schema.ts";
import { env } from "../env.ts";
import {
  type CookieStore,
  hashToken,
  readCookie,
} from "../auth/session.ts";

/**
 * Platform-administrator authentication.
 *
 * A second, deliberately small auth system beside `auth/session.ts`: a username
 * and a password instead of a provider, and a cookie that is accepted only by
 * `/api/admin`. Keeping the tables and the cookie name separate means a board
 * session can never be mistaken for an admin session, and deleting a user can
 * never delete an administrator.
 *
 * Passwords are argon2id through `Bun.password`. The only copy the database
 * holds is the hash.
 */

export const ADMIN_SESSION_COOKIE = "qqdraw_admin_session";

/** Lower case so sign-in is case-insensitive and the unique index is honest. */
export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password);
}

/**
 * Verify against a real hash even when the username does not exist, so a miss
 * costs the same as a wrong password. Without this, response time is an account
 * oracle. The dummy hash is generated once per process.
 */
let dummyHash: Promise<string> | null = null;
function dummyHashFor(): Promise<string> {
  dummyHash ??= Bun.password.hash("qqdraw-platform-admin-no-such-account");
  return dummyHash;
}

export function toPlatformAdmin(row: {
  id: string;
  username: string;
  createdAt: Date;
  lastLoginAt: Date | null;
}): PlatformAdmin {
  return {
    id: row.id,
    username: row.username,
    createdAt: row.createdAt.toISOString(),
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
  };
}

/** The row behind a sign-in, or `null` for an unknown username/wrong password. */
export async function authenticateAdmin(
  username: string,
  password: string,
): Promise<PlatformAdminRow | null> {
  const [row] = await db
    .select()
    .from(platformAdmins)
    .where(eq(platformAdmins.username, normalizeUsername(username)));

  const hash = row?.passwordHash ?? (await dummyHashFor());

  try {
    const ok = await Bun.password.verify(password, hash);
    return row && ok ? row : null;
  } catch {
    // A malformed stored hash reads as a failed sign-in, never as a 500.
    return null;
  }
}

// --- Sign-in throttling ----------------------------------------------------
//
// In-memory and per-process, which is enough for a single-replica deployment:
// the failure this prevents is online guessing, not a distributed attack. A
// multi-replica deployment should move this to Redis with the room bus.
//
// The control is a delay, not a lock. A lock keyed on the username is itself an
// attack: eight wrong guesses from anywhere lock the real administrator out of
// their own dashboard for a quarter of an hour, on demand, for as long as the
// attacker cares to repeat it. A growing pause still bounds how fast a password
// can be guessed, while a correct password always opens the door — so the honest
// person and the attacker get different outcomes from the same counter.

const ATTEMPT_WINDOW_MS = 15 * 60_000;
/** Failures that cost nothing. A person mistyping twice is not an attack. */
const FREE_ATTEMPTS = 3;
/** The longest pause, so a busy admin is never locked out for long. */
const MAX_DELAY_MS = 4_000;

type Attempt = { count: number; resetAt: number };
const attempts = new Map<string, Attempt>();

function attemptFor(username: string): Attempt | undefined {
  const attempt = attempts.get(username);
  if (!attempt) return undefined;
  if (attempt.resetAt <= Date.now()) {
    attempts.delete(username);
    return undefined;
  }
  return attempt;
}

/**
 * How long this attempt should be made to wait, in milliseconds.
 *
 * Zero for the first few mistakes, then doubling: 0.25s, 0.5s, 1s, 2s, capped at
 * four seconds. At the cap that is fifteen attempts a minute per username, which
 * against an argon2id hash and a password of any length is not a guessing rate.
 */
export function signInDelayFor(username: string): number {
  const attempt = attemptFor(normalizeUsername(username));
  if (!attempt || attempt.count <= FREE_ATTEMPTS) return 0;

  const over = attempt.count - FREE_ATTEMPTS - 1;
  return Math.min(MAX_DELAY_MS, 250 * 2 ** over);
}

/** Milliseconds until the window closes, so the caller can say how long. */
export function signInCooldownFor(username: string): number {
  const attempt = attemptFor(normalizeUsername(username));
  if (!attempt || attempt.count <= FREE_ATTEMPTS) return 0;
  return Math.max(0, attempt.resetAt - Date.now());
}

export function recordSignInFailure(username: string): void {
  const key = normalizeUsername(username);
  const attempt = attemptFor(key);
  if (attempt) {
    attempt.count += 1;
    return;
  }
  attempts.set(key, { count: 1, resetAt: Date.now() + ATTEMPT_WINDOW_MS });
}

export function clearSignInFailures(username: string): void {
  attempts.delete(normalizeUsername(username));
}

/** Resolves after a pause the caller asked for; a no-op for zero. */
export function pause(ms: number): Promise<void> {
  return ms > 0
    ? new Promise((resolve) => setTimeout(resolve, ms))
    : Promise.resolve();
}

// --- Sessions --------------------------------------------------------------

export async function createAdminSession(
  adminId: string,
  userAgent: string | null,
): Promise<{ token: string; maxAge: number }> {
  const token = randomBytes(32).toString("base64url");
  // Whole seconds, matching the cookie's `Max-Age`.
  const maxAge = Math.round(env.platformAdminSessionTtlHours * 60 * 60);

  await db.insert(platformAdminSessions).values({
    id: hashToken(token),
    adminId,
    expiresAt: new Date(Date.now() + maxAge * 1000),
    userAgent,
  });

  return { token, maxAge };
}

/**
 * Cookie → session → administrator. Expired rows are deleted on sight, like the
 * user session reader: this is the only place the table is read.
 */
export async function sessionAdmin(
  request: Request,
): Promise<PlatformAdmin | null> {
  const token = readCookie(request, ADMIN_SESSION_COOKIE);
  if (!token) return null;

  const id = hashToken(token);
  const [row] = await db
    .select({
      expiresAt: platformAdminSessions.expiresAt,
      id: platformAdmins.id,
      username: platformAdmins.username,
      createdAt: platformAdmins.createdAt,
      lastLoginAt: platformAdmins.lastLoginAt,
    })
    .from(platformAdminSessions)
    .innerJoin(
      platformAdmins,
      eq(platformAdminSessions.adminId, platformAdmins.id),
    )
    .where(eq(platformAdminSessions.id, id));

  if (!row) return null;

  if (row.expiresAt.getTime() <= Date.now()) {
    await db
      .delete(platformAdminSessions)
      .where(eq(platformAdminSessions.id, id));
    return null;
  }

  return toPlatformAdmin(row);
}

export async function revokeAdminSession(token: string): Promise<void> {
  await db
    .delete(platformAdminSessions)
    .where(eq(platformAdminSessions.id, hashToken(token)));
}

export async function setLastLogin(adminId: string): Promise<void> {
  await db
    .update(platformAdmins)
    .set({ lastLoginAt: new Date() })
    .where(eq(platformAdmins.id, adminId));
}

// Reuse the user cookie attributes (HttpOnly, SameSite, Secure, Path) through
// the Elysia jar so the two doors cannot drift.
export function setAdminSessionCookie(
  cookie: CookieStore,
  token: string,
  maxAge: number,
): void {
  cookie[ADMIN_SESSION_COOKIE]?.set({
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: env.isProduction,
    path: "/",
    maxAge,
  });
}

export function clearAdminSessionCookie(cookie: CookieStore): void {
  cookie[ADMIN_SESSION_COOKIE]?.remove();
}
