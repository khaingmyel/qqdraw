import type { BoardVisibility } from "./protocol";

/**
 * Platform settings, readable by the administrator dashboard and enforced by the
 * API. Deliberately small: every field here changes behaviour, so the table does
 * not accumulate knobs nobody wired.
 */

/** Who may use the agent when it is enabled. */
export const AI_ACCESS_MODES = ["everyone", "whitelist"] as const;

export type AiAccess = (typeof AI_ACCESS_MODES)[number];

/**
 * What the current caller may do with the agent.
 *
 * `reason` is for the UI: `null` means allowed, `"sign-in"` means a guest (the
 * board still shows the dock so the door is discoverable), `"off"` means the
 * platform switch is off, and `"not-whitelisted"` means the account is outside
 * the allow-list. The WS handler enforces the same answer again, server-side.
 */
export type AiCapability = {
  enabled: boolean;
  allowed: boolean;
  reason: "off" | "sign-in" | "not-whitelisted" | null;
};

export type PlatformSettings = {
  aiEnabled: boolean;
  aiAccess: AiAccess;
  /** Applied when a new board is created without an explicit visibility. */
  defaultBoardVisibility: BoardVisibility;
  /** `0` means unlimited. Enforced at board creation. */
  maxBoardsPerAccount: number;
  updatedAt: string;
};

/** One account on the agent allow-list, with the account details for display. */
export type AiWhitelistEntry = {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  addedAt: string;
};

/** The settings page's one read: the settings plus the allow-list. */
export type AdminSettingsResponse = {
  settings: PlatformSettings;
  whitelist: AiWhitelistEntry[];
};
