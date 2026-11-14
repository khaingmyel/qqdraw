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
 *
 * `unlimitedTurns` is the allow-list's second meaning. Listing an account says
 * the administrator trusts it, and a trusted account is not who the hourly
 * budget was written for, so a listed account asks as often as it likes. It is
 * `false` whenever `allowed` is, for the same reason a refusal cannot be
 * unlimited.
 */
export type AiCapability = {
  enabled: boolean;
  allowed: boolean;
  reason: "off" | "sign-in" | "not-whitelisted" | null;
  unlimitedTurns: boolean;
};

export type PlatformSettings = {
  aiEnabled: boolean;
  aiAccess: AiAccess;
  /** Applied when a new board is created without an explicit visibility. */
  defaultBoardVisibility: BoardVisibility;
  /** `0` means unlimited. Enforced at board creation. */
  maxBoardsPerAccount: number;
  /**
   * Turns one account may start per hour, or `null` for the deployment's own
   * default (`AGENT_ASKS_PER_HOUR`).
   *
   * Null rather than a copy of the environment value, because the two answer
   * different questions: the environment is what this deployment does unless an
   * administrator says otherwise, and the row is what they decided. Copying the
   * variable into the row on first boot would turn a default into a value that
   * silently outlives the deploy that set it — a `.env` edit would stop working
   * and nothing would say why.
   */
  agentAsksPerHour: number | null;
  updatedAt: string;
};

/**
 * The most turns an account may be given per hour.
 *
 * A ceiling rather than a policy: a turn costs real money and real seconds, so
 * a mistyped extra zero should be refused by the form and by the route instead
 * of quietly authorising a bill.
 */
export const MAX_AGENT_ASKS_PER_HOUR = 10_000;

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
  /**
   * What `AGENT_ASKS_PER_HOUR` says on this deployment.
   *
   * Shown beside the setting so `null` means something a reader can see: the
   * budget in force when an administrator has not chosen one.
   */
  agentAsksPerHourDefault: number;
};
