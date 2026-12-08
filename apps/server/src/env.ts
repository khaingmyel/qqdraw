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

const isProduction = process.env.NODE_ENV === "production";

/**
 * A positive number from the environment, or a boot failure.
 *
 * Every other tunable here is validated, and the ones that were not are the
 * ones that could be `NaN`: a misspelled `SESSION_TTL_DAYS` used to produce a
 * cookie with `Max-Age=NaN` rather than an error, which is a bug that can only
 * be found in production. A config that cannot mean what it says stops the
 * server instead.
 */
function envNumber(
  name: string,
  fallback: number,
  options: { min?: number; max?: number; integer?: boolean } = {},
): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;

  const value = Number(raw);
  const min = options.min ?? 0;
  const max = options.max ?? Number.MAX_SAFE_INTEGER;
  const sane =
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!options.integer || Number.isInteger(value));

  if (!sane) {
    throw new Error(
      `Invalid ${name}: ${raw}${options.integer ? " (expected a whole number)" : ""}`,
    );
  }
  return value;
}

/**
 * A deployment without a database URL is a misconfigured one, and the default
 * below is a developer convenience rather than a credential. In production it
 * must be said out loud, or a missing variable starts a server pointed at a
 * local database that may not exist — or worse, one that does.
 */
const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
if (databaseUrl === "" && isProduction) {
  throw new Error("DATABASE_URL must be set in production");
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
 * The addresses the development sign-in may open, if it is narrowed at all.
 *
 * Empty means "any address a developer types", which is what the dev form has
 * always done; setting it turns that door into a list. Either way it is shut in
 * production and it can never reach an account that Google has already claimed
 * — see `findOrCreateDevUser`.
 */
const authDevEmails = (process.env.AUTH_DEV_EMAILS ?? "")
  .split(",")
  .map((email) => email.trim().toLowerCase())
  .filter(Boolean);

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
 * The model that reads crop images.
 *
 * Separate from the planner so a deployment can recognise sketches with a
 * vision model and still plan with a text-only one; left unset it follows the
 * planner's model, which is the common case — one key, one endpoint, one model
 * that can do both.
 */
const agentVisionModel =
  process.env.AGENT_VISION_MODEL?.trim() || agentLlmModel;

/**
 * Whether recognition is available at all.
 *
 * Follows the key by default, and `0` turns it off without removing the key —
 * the same escape hatch `AGENT_PLANNER` has, so a vision outage is a restart
 * rather than a redeploy. `1` without a key is a configuration mistake, not a
 * silent no-op, because a switch that promises vision and cannot reach a model
 * is worse than one that is plainly off.
 */
const rawVisionEnabled =
  process.env.AGENT_VISION_ENABLED?.trim().toLowerCase() ?? "";
if (
  rawVisionEnabled !== "" &&
  rawVisionEnabled !== "0" &&
  rawVisionEnabled !== "1"
) {
  throw new Error(
    `Invalid AGENT_VISION_ENABLED: ${rawVisionEnabled} (expected "0" or "1")`,
  );
}
if (rawVisionEnabled === "1" && agentLlmApiKey === "") {
  throw new Error(
    "AGENT_VISION_ENABLED=1 needs AGENT_LLM_API_KEY; omit it to follow the key.",
  );
}
const agentVisionEnabled =
  rawVisionEnabled === ""
    ? agentLlmApiKey !== ""
    : rawVisionEnabled === "1";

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
    databaseUrl || "postgres://qqdraw:qqdraw@localhost:5432/qqdraw",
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
  isProduction,
  /**
   * The dev-only sign-in (Phase 0) exists so the app can be used and tested
   * before a Google OAuth client exists. It is refused in production, whatever
   * the variable says — an environment file must not be able to open a
   * password-free door on a live deployment.
   *
   * `NODE_ENV !== "production"` is the guard that matters, and it is worth
   * knowing how thin it is: a runtime that never sets `NODE_ENV` is not a
   * production deployment as far as this check can tell. The rest of the
   * protection is in the sign-in itself, which can never take over an account
   * that has signed in with Google (`findOrCreateDevUser`), and in `AUTH_DEV_EMAILS`
   * for a deployment that wants the door open to one address only.
   */
  authDevEnabled:
    process.env.AUTH_DEV_BYPASS === "1" &&
    process.env.NODE_ENV !== "production",
  /** Addresses the development sign-in may open. Empty means any. */
  authDevEmails,
  /** How long a session lives. Fixed, not sliding: see docs/saas.md. */
  sessionTtlDays: envNumber("SESSION_TTL_DAYS", 30, { min: 1, max: 365 }),

  /**
   * Invitations. Without a provider the invite link is logged instead of sent,
   * which is what keeps the flow usable in development and in the smoke test —
   * and why the create-invite response always carries the link back to the
   * owner, who can pass it on by hand.
   */
  inviteTtlDays: envNumber("INVITE_TTL_DAYS", 7, { min: 1, max: 365 }),
  mailFrom: process.env.MAIL_FROM?.trim() ?? "qqdraw <no-reply@qqdraw.local>",
  resendApiKey: process.env.RESEND_API_KEY?.trim() ?? "",
  mailEnabled: (process.env.RESEND_API_KEY?.trim() ?? "") !== "",

  /**
   * Abuse ceilings. The product has no accounts to bill and no traffic to shape,
   * but it does have three things that cost money or reach a stranger: creating
   * boards, inviting by email, and sending mail. Each is bounded per hour per
   * account, and mail additionally per process so one deployment cannot be used
   * to fan out through the provider's account.
   */
  boardsPerHour: envNumber("BOARDS_PER_HOUR", 60, {
    min: 1,
    integer: true,
  }),
  invitesPerHour: envNumber("INVITES_PER_HOUR", 30, {
    min: 1,
    integer: true,
  }),
  invitesPerBoardPerHour: envNumber("INVITES_PER_BOARD_PER_HOUR", 20, {
    min: 1,
    integer: true,
  }),
  mailSendsPerHour: envNumber("MAIL_SENDS_PER_HOUR", 100, {
    min: 1,
    integer: true,
  }),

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
  /**
   * Recognition: the model that reads crops, and whether it is on. The feature
   * is refused, not degraded, when this is false — see docs/blackboard.md §3.
   */
  agentVisionModel,
  agentVisionEnabled,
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
  roomIdleMs: envNumber("ROOM_IDLE_MS", 60_000, { min: 1_000 }),
  sceneFlushMs: envNumber("SCENE_FLUSH_MS", 1_500, { min: 50 }),
  /**
   * How much scene one board may hold.
   *
   * Files have had a ceiling since they moved out of the row; elements had none,
   * which meant any signed-in person on a public board could grow one in memory
   * and in Postgres without limit. Two bounds rather than one because they fail
   * differently: `maxBoardElements` stops a flood of small shapes, and
   * `maxBoardSceneBytes` stops ten thousand large ones. A board already over a
   * bound when it loads is left alone — dropping stored work to meet a limit is
   * not a limit, it is data loss.
   */
  maxBoardElements: envNumber("MAX_BOARD_ELEMENTS", 20_000, {
    min: 1,
    integer: true,
  }),
  maxBoardSceneBytes: envNumber("MAX_BOARD_SCENE_BYTES", 16 * 1024 * 1024, {
    min: 1024,
    integer: true,
  }),
  /**
   * How many bytes of files one board may keep.
   *
   * A per-file cap only bounds one paste; this bounds a board's collection,
   * which is what grows over time. Files the canvas no longer references stop
   * counting once the room settles, so deleting an image makes room again.
   */
  maxBoardFileBytes: envNumber("MAX_BOARD_FILE_BYTES", 100 * 1024 * 1024, {
    min: 1024,
    integer: true,
  }),
  /**
   * Where uploaded bytes live. Postgres keeps the metadata (`board_files`); the
   * bytes themselves are content-addressed blobs, so a board's row stays small
   * and a dump does not carry every screenshot. Defaults to `apps/server/.files`
   * so a checkout works unconfigured; `FILES_DIR` points a deployment at a
   * volume that outlives the process.
   */
  filesDir,
};

/**
 * Names the door that is open, on every boot, rather than in a comment.
 *
 * A password-free sign-in is the one setting where "it was on in the .env" is
 * indistinguishable from "the deployment is compromised", so it says so out
 * loud. It is a warning and not a failure because development needs it.
 */
if (env.authDevEnabled) {
  console.warn(
    "\n  WARNING  dev sign-in is enabled (AUTH_DEV_BYPASS=1). No password is required," +
      "\n           and NODE_ENV is not \"production\". Turn it off for anything public.\n",
  );
}
