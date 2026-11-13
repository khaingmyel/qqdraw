import type {
  AiAccess,
  AiCapability,
  AiWhitelistEntry,
  BoardVisibility,
  PlatformSettings,
} from "@qqdraw/shared";
import { desc, eq } from "drizzle-orm";
import { db } from "../db/index.ts";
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
  defaultBoardVisibility: "public",
  maxBoardsPerAccount: 0,
  // A sentinel, not a real edit: the settings row has never been written.
  updatedAt: new Date(0).toISOString(),
};

function toSettings(row: PlatformSettingsRow): PlatformSettings {
  return {
    aiEnabled: row.aiEnabled,
    aiAccess: row.aiAccess,
    defaultBoardVisibility: row.defaultBoardVisibility,
    maxBoardsPerAccount: row.maxBoardsPerAccount,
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
 * The platform switch and the caller's place in it, in one answer.
 *
 * The WS `ask` handler and the board's dock must agree; both call this. Guests
 * are told `"sign-in"` rather than `"not-whitelisted"` so the UI can keep the
 * dock visible as the way in, while the server still refuses the turn.
 */
export async function aiCapabilityFor(
  userId: string | null,
): Promise<AiCapability> {
  const settings = await getPlatformSettings();

  if (!settings.aiEnabled) {
    return { enabled: false, allowed: false, reason: "off" };
  }
  if (!userId) {
    return { enabled: true, allowed: false, reason: "sign-in" };
  }
  if (settings.aiAccess === "everyone") {
    return { enabled: true, allowed: true, reason: null };
  }

  const [row] = await db
    .select({ userId: platformAiWhitelist.userId })
    .from(platformAiWhitelist)
    .where(eq(platformAiWhitelist.userId, userId));

  return row
    ? { enabled: true, allowed: true, reason: null }
    : { enabled: true, allowed: false, reason: "not-whitelisted" };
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
