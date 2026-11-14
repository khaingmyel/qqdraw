import type {
  AiAccess,
  AiCapability,
  AiWhitelistEntry,
  BoardVisibility,
  PlatformSettings,
} from "@qqdraw/shared";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { env } from "../env.ts";
import {
  platformAiWhitelist,
  platformSettings,
  users,
} from "../db/schema.ts";
import type { PlatformSettingsRow } from "../db/schema.ts";

/**
 * Platform settings and the agent allow-list.
 *
 * A neutral module rather than part of `admin/service.ts`: the WS handler has to
 * ask the same questions as the dashboard, and a realtime import from an admin
 * route module would blur the door. Reads here are always fresh — an
 * administrator turning the agent off should take effect on the next ask, not
 * after a cache expires.
 */

const SETTINGS_ID = "global";

/** What the product does before an administrator changes anything. */
const DEFAULTS: PlatformSettings = {
  aiEnabled: true,
  aiAccess: "everyone",
  // Private unless an administrator decides otherwise: a board whose link has
  // never left the owner's screen is not on the open web by default.
  defaultBoardVisibility: "private",
  maxBoardsPerAccount: 0,
  // Null, not the environment value: the row is an administrator's decision, and
  // the default belongs to the deployment. See `askLimitFor`.
  agentAsksPerHour: null,
  // A sentinel, not a real edit: the settings row has never been written.
  updatedAt: new Date(0).toISOString(),
};

function toSettings(row: PlatformSettingsRow): PlatformSettings {
  return {
    aiEnabled: row.aiEnabled,
    aiAccess: row.aiAccess,
    defaultBoardVisibility: row.defaultBoardVisibility,
    maxBoardsPerAccount: row.maxBoardsPerAccount,
    agentAsksPerHour: row.agentAsksPerHour ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const [row] = await db
    .select()
    .from(platformSettings)
    .where(eq(platformSettings.id, SETTINGS_ID));

  return row ? toSettings(row) : DEFAULTS;
}

export type PlatformSettingsPatch = {
  aiEnabled?: boolean;
  aiAccess?: AiAccess;
  defaultBoardVisibility?: BoardVisibility;
  maxBoardsPerAccount?: number;
  /** `null` clears an administrator's value and returns to the deployment default. */
  agentAsksPerHour?: number | null;
};

/**
 * Writes the settings row, creating it on first save. `onConflictDoUpdate` keeps
 * this a single statement, so two administrators saving at once cannot produce
 * two rows.
 */
export async function updatePlatformSettings(
  patch: PlatformSettingsPatch,
): Promise<PlatformSettings> {
  const [row] = await db
    .insert(platformSettings)
    .values({ id: SETTINGS_ID, ...patch, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: platformSettings.id,
      set: { ...patch, updatedAt: new Date() },
    })
    .returning();

  return toSettings(row!);
}

/**
 * The turn budget in force.
 *
 * One question, answered in one place: an administrator's value when there is
 * one, the deployment's `AGENT_ASKS_PER_HOUR` otherwise. The realtime handler
 * asks this on every turn, so a change in the dashboard applies to the next ask
 * rather than at the next restart.
 */
export function askLimitFor(settings: PlatformSettings): number {
  return settings.agentAsksPerHour ?? env.agentAsksPerHour;
}

/** Is this account on the agent allow-list? */
export async function isAiWhitelisted(userId: string): Promise<boolean> {
  const [listed] = await db
    .select({ userId: platformAiWhitelist.userId })
    .from(platformAiWhitelist)
    .where(eq(platformAiWhitelist.userId, userId));

  return listed !== undefined;
}

/**
 * The decision, written without the reads, so a test can hand it literals.
 *
 * The allow-list means two things, and both are decided here: the list is who may
 * enter when access is restricted, and it is who is exempt from the hourly turn
 * budget. The second meaning holds under `everyone` as well — an administrator
 * who lists an account while everyone may ask is saying "this one is trusted",
 * not "this one is no more trusted than the rest".
 */
export function capabilityFrom(
  settings: PlatformSettings,
  userId: string | null,
  listed: boolean,
): AiCapability {
  if (!settings.aiEnabled) {
    return {
      enabled: false,
      allowed: false,
      reason: "off",
      unlimitedTurns: false,
    };
  }
  if (!userId) {
    return {
      enabled: true,
      allowed: false,
      reason: "sign-in",
      unlimitedTurns: false,
    };
  }
  if (!listed && settings.aiAccess === "whitelist") {
    return {
      enabled: true,
      allowed: false,
      reason: "not-whitelisted",
      unlimitedTurns: false,
    };
  }

  return { enabled: true, allowed: true, reason: null, unlimitedTurns: listed };
}

/**
 * The platform switch and the caller's place in it, in one answer.
 *
 * The WS `ask` handler and the board's dock must agree; both call this. Guests
 * are told `"sign-in"` rather than `"not-whitelisted"` so the UI can keep the
 * dock visible as the way in, while the server still refuses the turn.
 *
 * `settings` is accepted so a caller that needs more than the capability — the
 * ask handler also reads the turn budget — reads the row once instead of twice.
 */
export async function aiCapabilityFor(
  userId: string | null,
  settings?: PlatformSettings,
): Promise<AiCapability> {
  const row = settings ?? (await getPlatformSettings());
  // Asked even under `everyone`, where the list does not gate entry: it still
  // decides whether this caller is exempt from the turn budget.
  const listed = userId !== null && (await isAiWhitelisted(userId));

  return capabilityFrom(row, userId, listed);
}

/** The allow-list with account details, newest addition first. */
export async function listAiWhitelist(): Promise<AiWhitelistEntry[]> {
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      avatarUrl: users.avatarUrl,
      addedAt: platformAiWhitelist.createdAt,
    })
    .from(platformAiWhitelist)
    .innerJoin(users, eq(users.id, platformAiWhitelist.userId))
    .orderBy(desc(platformAiWhitelist.createdAt));

  return rows.map((row) => ({
    userId: row.userId,
    name: row.name,
    email: row.email,
    avatarUrl: row.avatarUrl,
    addedAt: row.addedAt.toISOString(),
  }));
}

/** Idempotent: adding an account that is already listed is not an error. */
export async function addAiWhitelistUser(
  userId: string,
  addedBy: string,
): Promise<void> {
  await db
    .insert(platformAiWhitelist)
    .values({ userId, addedBy })
    .onConflictDoNothing({ target: platformAiWhitelist.userId });
}

export async function removeAiWhitelistUser(userId: string): Promise<boolean> {
  const rows = await db
    .delete(platformAiWhitelist)
    .where(eq(platformAiWhitelist.userId, userId))
    .returning({ userId: platformAiWhitelist.userId });

  return rows.length > 0;
}
