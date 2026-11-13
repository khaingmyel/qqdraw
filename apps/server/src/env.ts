import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Env lives once, at the repo root (`<repo>/.env`). Bun only auto-loads `.env`
 * from the current working directory, so pull the root file in before anything
 * reads `process.env`. `loadEnvFile` never overwrites variables that are
 * already set, so real process env wins in production.
 */
function loadRootEnv(): void {
  const candidates = [
    // apps/server/src/env.ts → <repo>/.env
    fileURLToPath(new URL("../../../.env", import.meta.url)),
    resolve(process.cwd(), "../../.env"),
    resolve(process.cwd(), ".env"),
  ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      process.loadEnvFile(candidate);
    } catch {
      // A malformed .env shouldn't stop the server from booting; the required
      // vars are validated below.
    }
    return;
  }
}

loadRootEnv();

const rawPort = process.env.PORT ?? "3001";
const port = Number(rawPort);

if (!Number.isInteger(port) || port <= 0) {
  throw new Error(`Invalid PORT: ${rawPort}`);
}

const allowedOrigins = (
  process.env.WEB_ORIGINS ?? "http://localhost:3000,http://127.0.0.1:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

/**
 * Both halves of the OAuth client, or nothing. A half-configured client is
 * worse than none: it would render a button that cannot work.
 */
const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() ?? "";
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";

/**
 * The agent's judgement endpoint.
 *
 * The full path, not the host root, so it can point at a proxy or a local stub.
 * Deliberately not `TYPESAFE_BASE_URL`: the SDK reads that name for the root and
 * appends `/v1/systemone` itself, and one variable meaning two things is how a
 * request ends up at `/v1/systemone/v1/systemone`. Trailing slashes are dropped
 * so an inherited `.../systemone/` cannot produce a doubled path.
 */
const typesafeSystemOneUrl = (
  process.env.TYPESAFE_SYSTEM_ONE_URL?.trim() ||
  "https://api.typesafe.ai/v1/systemone"
).replace(/\/+$/, "");

try {
  new URL(typesafeSystemOneUrl);
} catch {
  throw new Error(`Invalid TYPESAFE_SYSTEM_ONE_URL: ${typesafeSystemOneUrl}`);
}

/**
 * The agent's planner: an OpenAI-compatible chat model that decides what a
 * request is made of.
 *
 * The base URL here is the host root (`.../v1`), the opposite of the Jev endpoint
 * above, because this follows the OpenAI convention: the transport appends
 * `/chat/completions`. Point it at anything that speaks that shape, including a
 * local server, which is also why the key is optional until a planner is chosen.
 */
const agentLlmBaseUrl = (
  process.env.AGENT_LLM_BASE_URL?.trim() || "https://api.openai.com/v1"
).replace(/\/+$/, "");

try {
  new URL(agentLlmBaseUrl);
} catch {
  throw new Error(`Invalid AGENT_LLM_BASE_URL: ${agentLlmBaseUrl}`);
}

const agentLlmApiKey = process.env.AGENT_LLM_API_KEY?.trim() ?? "";
const agentLlmModel = process.env.AGENT_LLM_MODEL?.trim() || "gpt-4o-mini";

/**
 * Which planner a turn uses.
 *
 * `stub` draws a fixed diagram so the wave can be watched with no model at all;
 * `llm` asks the configured model. Left unset it follows the key: a configured
 * deployment plans for real, a bare checkout still has something to look at.
 */
const rawAgentPlanner = process.env.AGENT_PLANNER?.trim().toLowerCase() ?? "";
if (rawAgentPlanner !== "" && rawAgentPlanner !== "stub" && rawAgentPlanner !== "llm") {
  throw new Error(
    `Invalid AGENT_PLANNER: ${rawAgentPlanner} (expected "stub" or "llm")`,
  );
}
if (rawAgentPlanner === "llm" && agentLlmApiKey === "") {
  throw new Error(
    "AGENT_PLANNER=llm needs AGENT_LLM_API_KEY; omit it to run the stub.",
  );
}

const agentPlanner: "stub" | "llm" =
  rawAgentPlanner === "stub" || rawAgentPlanner === "llm"
    ? rawAgentPlanner
    : agentLlmApiKey !== ""
      ? "llm"
      : "stub";

/**
 * How many turns one account may start in an hour.
 *
 * A turn costs money, so the limit is a budget rather than a rate: a person who
 * has used their hour should be told when they may ask again, not throttled into
 * a retry loop.
 */
const rawAsksPerHour = Number(process.env.AGENT_ASKS_PER_HOUR ?? 12);
if (!Number.isInteger(rawAsksPerHour) || rawAsksPerHour <= 0) {
  throw new Error(
    `Invalid AGENT_ASKS_PER_HOUR: ${process.env.AGENT_ASKS_PER_HOUR} (expected a positive whole number)`,
  );
}

/**
 * How slow a turn is drawn, as a multiplier on its waits.
 *
 * 1 is the default; 2 draws at half speed, 0.5 twice as fast. A multiplier of a
 * *delay* rather than a "pace", because a bigger pace number could plausibly
 * mean either direction, and guessing wrong means shipping a setting nobody can
 * tune without reading the source.
 */
const agentDelayScale = Number(process.env.AGENT_DELAY_SCALE ?? 1);
if (
  !Number.isFinite(agentDelayScale) ||
  agentDelayScale < 0.25 ||
  agentDelayScale > 10
) {
  throw new Error(
    `Invalid AGENT_DELAY_SCALE: ${process.env.AGENT_DELAY_SCALE} (expected a number from 0.25 to 10)`,
  );
}

/**
 * Platform administration.
 *
 * The default administrator is seeded from the environment on boot (and by
 * `bun run admin:seed`). Both halves are required together: a username without
 * a password is a half-configured door, and the seed would otherwise create an
 * account nobody can sign in to. Usernames are lower-cased because sign-in is
 * case-insensitive.
 *
 * The password is only written when the account does not exist, so a normal
 * boot never silently resets a rotated password. `PLATFORM_ADMIN_RESET_PASSWORD=1`
 * opts into resetting the seeded account on the next boot, which is how a
 * forgotten password is recovered without a database prompt.
 */
const platformAdminUsername = (
  process.env.PLATFORM_ADMIN_USERNAME ?? ""
)
  .trim()
  .toLowerCase();
const platformAdminPassword = process.env.PLATFORM_ADMIN_PASSWORD ?? "";
const platformAdminResetPassword =
  process.env.PLATFORM_ADMIN_RESET_PASSWORD === "1";

if ((platformAdminUsername === "") !== (platformAdminPassword === "")) {
  throw new Error(
    "PLATFORM_ADMIN_USERNAME and PLATFORM_ADMIN_PASSWORD must be set together",
  );
}

if (platformAdminUsername !== "") {
  if (!/^[a-z0-9][a-z0-9._-]{2,63}$/.test(platformAdminUsername)) {
    throw new Error(
      `Invalid PLATFORM_ADMIN_USERNAME: "${platformAdminUsername}" (3-64 chars: letters, digits, dot, underscore, hyphen)`,
    );
  }
  if (platformAdminPassword.length < 8 || platformAdminPassword.length > 200) {
    throw new Error(
      "Invalid PLATFORM_ADMIN_PASSWORD (expected 8-200 characters)",
    );
  }
}

/** How long an administrator session lives. Shorter than a user session by design. */
const rawAdminSessionTtlHours = Number(
  process.env.PLATFORM_ADMIN_SESSION_TTL_HOURS ?? 12,
);
if (!Number.isFinite(rawAdminSessionTtlHours) || rawAdminSessionTtlHours <= 0) {
  throw new Error(
    `Invalid PLATFORM_ADMIN_SESSION_TTL_HOURS: ${process.env.PLATFORM_ADMIN_SESSION_TTL_HOURS} (expected a positive number)`,
  );
}

/**
 * Where uploaded bytes live. Postgres keeps the metadata (`board_files`); the
 * bytes themselves are content-addressed blobs, so a board's row stays small and
 * a dump does not carry every screenshot. Defaults to `apps/server/.files` so a
 * checkout works unconfigured; `FILES_DIR` points a deployment at a volume that
 * outlives the process.
 */
const filesDir = resolve(
  process.env.FILES_DIR ?? fileURLToPath(new URL("../.files", import.meta.url)),
);

export const env = {
  port,
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://qqdraw:qqdraw@localhost:5432/qqdraw",
  /**
   * Comma separated list of browser origins allowed to call the API.
   */
  allowedOrigins,
  /**
   * Where the browser goes after signing in or failing to. The web app owns the
   * gallery, the API only owns the cookie, so the callback hands the browser
   * back to the first allowed origin.
   */
  webUrl: process.env.WEB_URL ?? allowedOrigins[0] ?? "http://localhost:3000",
  isProduction: process.env.NODE_ENV === "production",
  /**
   * The dev-only sign-in (Phase 0) exists so the app can be used and tested
   * before a Google OAuth client exists. It is refused in production, whatever
   * the variable says — an environment file must not be able to open a
   * password-free door on a live deployment.
   */
  authDevEnabled:
    process.env.AUTH_DEV_BYPASS === "1" &&
    process.env.NODE_ENV !== "production",
  /** How long a session lives. Fixed, not sliding: see docs/saas.md. */
  sessionTtlDays: Number(process.env.SESSION_TTL_DAYS ?? 30),

  /**
   * Invitations. Without a provider the invite link is logged instead of sent,
   * which is what keeps the flow usable in development and in the smoke test —
   * and why the create-invite response always carries the link back to the
   * owner, who can pass it on by hand.
   */
  inviteTtlDays: Number(process.env.INVITE_TTL_DAYS ?? 7),
  mailFrom: process.env.MAIL_FROM?.trim() ?? "qqdraw <no-reply@qqdraw.local>",
  resendApiKey: process.env.RESEND_API_KEY?.trim() ?? "",
  mailEnabled: (process.env.RESEND_API_KEY?.trim() ?? "") !== "",

  /**
   * The agent's judgement layer (TypeSafe). Without a key there is no model to
   * ask, so the agent is unavailable rather than silently guessing. The model is
   * pinned by `TYPESAFE_MODEL` once its thresholds have been tuned against real
   * boards, because an alias moves and its answers move with it.
   */
  typesafeApiKey: process.env.TYPESAFE_API_KEY?.trim() ?? "",
  typesafeModel: process.env.TYPESAFE_MODEL?.trim() || "jev-latest",
  typesafeSystemOneUrl,
  typesafeEnabled: (process.env.TYPESAFE_API_KEY?.trim() ?? "") !== "",

  /**
   * The agent's planner (OpenAI-compatible). Separate from the judgement layer
   * above on purpose: one decides what a diagram is made of, the other decides
   * what a person's label means. They are different jobs, different models and
   * different failure modes, and a single variable for both would blur that.
   */
  agentPlanner,
  agentLlmApiKey,
  agentLlmBaseUrl,
  agentLlmModel,
  agentAsksPerHour: rawAsksPerHour,
  agentDelayScale,

  /**
   * Google sign-in (Phase 1). `googleEnabled` is what every surface branches on:
   * the routes and the button both disappear when it is false.
   */
  googleClientId,
  googleClientSecret,
  googleEnabled: googleClientId !== "" && googleClientSecret !== "",
  /**
   * Normally derived from the incoming request, so the value matches the host
   * the browser actually used (which is what Google compares). Set this only
   * when the API sits behind something that rewrites `Host`.
   */
  googleRedirectUri: process.env.GOOGLE_REDIRECT_URI?.trim() ?? "",

  /**
   * The platform-admin door (`/admin`). `platformAdminEnabled` is false until a
   * username and password are configured; the seed then creates the account and
   * the routes work. Without it the dashboard renders "not configured" rather
   * than an empty login form.
   */
  platformAdminUsername,
  platformAdminPassword,
  platformAdminResetPassword,
  platformAdminEnabled:
    platformAdminUsername !== "" && platformAdminPassword !== "",
  platformAdminSessionTtlHours: rawAdminSessionTtlHours,
  /**
   * How long a room may sit in memory without clients before it is flushed and
   * dropped. Rooms are rebuilt from Postgres on the next join.
   */
  roomIdleMs: Number(process.env.ROOM_IDLE_MS ?? 60_000),
  sceneFlushMs: Number(process.env.SCENE_FLUSH_MS ?? 1_500),
  /**
   * How many bytes of files one board may keep.
   *
   * A per-file cap only bounds one paste; this bounds a board's collection,
   * which is what grows over time. Files the canvas no longer references stop
   * counting once the room settles, so deleting an image makes room again.
   */
  maxBoardFileBytes: Number(process.env.MAX_BOARD_FILE_BYTES ?? 100 * 1024 * 1024),
  /**
   * Where uploaded bytes live. Postgres keeps the metadata (`board_files`); the
   * bytes themselves are content-addressed blobs, so a board's row stays small
   * and a dump does not carry every screenshot. Defaults to `apps/server/.files`
   * so a checkout works unconfigured; `FILES_DIR` points a deployment at a
   * volume that outlives the process.
   */
  filesDir,
};
