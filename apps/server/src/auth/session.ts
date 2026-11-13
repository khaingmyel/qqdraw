import { createHash, randomBytes } from "node:crypto";
import type { AccountUser } from "@qqdraw/shared";
import type { Context } from "elysia";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "../db/index.ts";
import { sessions, users } from "../db/schema.ts";
import type { GoogleProfile } from "./google.ts";
import { env } from "../env.ts";

/**
 * Sessions.
 *
 * An opaque token in an `HttpOnly` cookie, stored only as its SHA-256. Nothing
 * here knows about Google — Phase 1 fills `users.google_sub` and calls
 * `createSession` exactly like the dev sign-in does, which is the point of
 * keeping the provider at the edge.
 */

export const SESSION_COOKIE = "qqdraw_session";

/** Elysia's per-request cookie jar, typed once so helpers stay readable. */
export type CookieStore = Context["cookie"];

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Reads one cookie straight off the request. Used by the routes and by the
 * WebSocket upgrade, where there is no Elysia cookie jar yet.
 */
export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;

  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== name) continue;

    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return null;
    }
  }

  return null;
}

export async function createSession(
  userId: string,
  userAgent: string | null,
): Promise<{ token: string; maxAge: number }> {
  const token = randomBytes(32).toString("base64url");
  const maxAge = Math.round(env.sessionTtlDays * 24 * 60 * 60);

  await db.insert(sessions).values({
    id: hashToken(token),
    userId,
    expiresAt: new Date(Date.now() + maxAge * 1000),
    userAgent,
  });

  return { token, maxAge };
}

const toAccountUser = (row: {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  plan: string;
}): AccountUser => ({
  id: row.id,
  email: row.email,
  name: row.name,
  avatarUrl: row.avatarUrl,
  plan: row.plan,
});

/**
 * Cookie → session → user. Expired rows are deleted on sight rather than by a
 * sweeper: a session is only ever read here, so that is where it is cheap.
 */
export async function sessionUser(
  request: Request,
): Promise<AccountUser | null> {
  const token = readCookie(request, SESSION_COOKIE);
  if (!token) return null;

  const id = hashToken(token);
  const [row] = await db
    .select({
      expiresAt: sessions.expiresAt,
      id: users.id,
      email: users.email,
      name: users.name,
      avatarUrl: users.avatarUrl,
      plan: users.plan,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(eq(sessions.id, id));

  if (!row) return null;

  if (row.expiresAt.getTime() <= Date.now()) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }

  return toAccountUser(row);
}

export async function revokeSession(token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, hashToken(token)));
}

/** "Sign out everywhere" is a delete, which is the payoff of a session table. */
export async function revokeAllSessions(userId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.userId, userId));
}

/**
 * Find or create the account behind a dev sign-in.
 *
 * Keyed on email because that is all the dev form collects. Phase 1 keys on
 * `google_sub` instead and only falls back to email for the first link.
 *
 * The one address this must never open is an account Google has already
 * claimed: dev sign-in asks for no proof of anything, so letting it resolve to a
 * real person's row would be a password-free takeover of every account on the
 * deployment. Google-linked rows are therefore refused, which also keeps the
 * two paths honest — a dev account can be adopted by its owner through Google,
 * and never the other way round.
 */
export async function findOrCreateDevUser(
  email: string,
  name: string,
): Promise<AccountUser> {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedName =
    name.trim() || normalizedEmail.split("@")[0] || "Dev";

  const [existing] = await db
    .select({ id: users.id, googleSub: users.googleSub })
    .from(users)
    .where(eq(users.email, normalizedEmail));

  if (existing?.googleSub) throw new DevSignInRefusedError();

  const [row] = await db
    .insert(users)
    .values({
      email: normalizedEmail,
      name: normalizedName,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.email,
      set: { name: normalizedName, lastSeenAt: new Date() },
      // The conflict target is a Google-linked row if it exists; the check above
      // saw it a moment ago, but the guard is repeated here so a row linked in
      // between cannot be renamed by a dev sign-in.
      where: isNull(users.googleSub),
    })
    .returning();

  if (!row) throw new DevSignInRefusedError();

  return toAccountUser(row);
}

export function setSessionCookie(
  cookie: CookieStore,
  token: string,
  maxAge: number,
): void {
  cookie[SESSION_COOKIE]?.set({
    value: token,
    httpOnly: true,
    // `lax` is the whole CSRF story for cookie-auth mutations: it blocks
    // cross-site POSTs while still allowing a link into /b/<id> to work.
    sameSite: "lax",
    secure: env.isProduction,
    path: "/",
    maxAge,
  });
}

export function clearSessionCookie(cookie: CookieStore): void {
  cookie[SESSION_COOKIE]?.remove();
}

type CookieOptions = {
  maxAge: number;
  httpOnly?: boolean;
  sameSite?: "Lax" | "Strict" | "None";
  secure?: boolean;
  path?: string;
};

/**
 * The same cookie attributes `setSessionCookie` uses, as a header value.
 *
 * OAuth redirects build their `Response` by hand (the status and `Location`
 * must not be rewritten by a serializer), so the cookies are attached
 * explicitly rather than through the Elysia jar. One definition, two carriers.
 */
export function serializeCookie(
  name: string,
  value: string,
  options: CookieOptions,
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${options.path ?? "/"}`,
    `Max-Age=${options.maxAge}`,
  ];

  if (options.httpOnly !== false) parts.push("HttpOnly");
  parts.push(`SameSite=${options.sameSite ?? "Lax"}`);
  if (options.secure ?? env.isProduction) parts.push("Secure");

  return parts.join("; ");
}

export function clearCookieHeader(name: string): string {
  return serializeCookie(name, "", { maxAge: 0 });
}

/** Raised when a dev sign-in is asked to open an account it may not. */
export class DevSignInRefusedError extends Error {}

/** Raised when a Google identity cannot be attached to an existing account. */
export class EmailInUseError extends Error {}
export class UnverifiedEmailError extends Error {}

/**
 * Google account → account row.
 *
 * Three cases, in order: the subject is already known (update the display
 * details); a dev-made account owns the email (link it, but only when Google
 * says the email is verified, so an unverified claim cannot take over a row);
 * otherwise create one.
 */
export async function findOrCreateGoogleUser(
  profile: GoogleProfile,
): Promise<AccountUser> {
  const [known] = await db
    .select()
    .from(users)
    .where(eq(users.googleSub, profile.sub));

  if (known) {
    const [updated] = await db
      .update(users)
      .set({
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        lastSeenAt: new Date(),
      })
      .where(eq(users.id, known.id))
      .returning();

    return toAccountUser(updated!);
  }

  if (!profile.emailVerified) throw new UnverifiedEmailError();

  const [byEmail] = await db
    .select()
    .from(users)
    .where(eq(users.email, profile.email));

  if (byEmail) {
    // A different Google subject on the same email is two identities, not one
    // person signing in twice. Refuse rather than merge them.
    if (byEmail.googleSub && byEmail.googleSub !== profile.sub) {
      throw new EmailInUseError();
    }

    const [linked] = await db
      .update(users)
      .set({
        googleSub: profile.sub,
        name: profile.name,
        avatarUrl: profile.avatarUrl,
        lastSeenAt: new Date(),
      })
      .where(and(eq(users.id, byEmail.id), isNull(users.googleSub)))
      .returning();

    if (!linked) throw new EmailInUseError();
    return toAccountUser(linked);
  }

  const [created] = await db
    .insert(users)
    .values({
      googleSub: profile.sub,
      email: profile.email,
      name: profile.name,
      avatarUrl: profile.avatarUrl,
      lastSeenAt: new Date(),
    })
    .returning();

  return toAccountUser(created!);
}
