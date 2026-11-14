/**
 * End-to-end check for the platform administration API.
 *
 *   bun run --cwd apps/server admin:smoke
 *
 * Boots a scratch API with an environment-seeded administrator and drives the
 * dashboard routes: the anonymous door, a failed and a successful sign-in, the
 * data reads, administrator creation and removal, and sign-out. Migrations must
 * already be applied (`bun run db:migrate`).
 */
import postgres from "postgres";

const PORT = Number(process.env.ADMIN_SMOKE_PORT ?? 3988);
const BASE = `http://127.0.0.1:${PORT}`;
const DATABASE_URL =
  process.env.DATABASE_URL ?? "postgres://qqdraw:qqdraw@localhost:5432/qqdraw";

const USERNAME = "smoke-admin";
const PASSWORD = "smoke-admin-password";
const SECOND_USERNAME = "smoke-second";
const SECOND_PASSWORD = "smoke-second-password";
const AI_USER_EMAIL = "smoke-ai-user@example.com";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForServer(): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch(`${BASE}/api/health`);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error("API did not become healthy in time");
}

async function json(path: string, cookie?: string): Promise<unknown> {
  const response = await fetch(`${BASE}${path}`, {
    headers: cookie ? { cookie } : undefined,
  });
  assert(response.ok, `GET ${path} returned ${response.status}`);
  return response.json();
}

/**
 * What `/me` says about the agent for a signed-in account — the same answer the
 * ask handler budgets with.
 *
 * `null` when this deployment has development sign-in turned off, so the check
 * is skipped rather than failed on a deployment where the door does not exist.
 */
async function aiFor(
  email: string,
): Promise<{ allowed: boolean; unlimitedTurns: boolean } | null> {
  const signIn = await fetch(`${BASE}/api/auth/dev`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  });
  if (signIn.status === 404) return null;

  assert(signIn.status === 200, `dev sign-in returned ${signIn.status}`);
  const [setCookie] = signIn.headers.getSetCookie();
  assert(setCookie, "dev sign-in sets a cookie");

  const me = (await json("/api/auth/me", setCookie.split(";")[0]!)) as {
    ai: { allowed: boolean; unlimitedTurns: boolean };
  };
  return me.ai;
}

async function main() {
  const server = Bun.spawn(["bun", "src/index.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env: {
      ...process.env,
      PORT: String(PORT),
      // The known password is forced so an interrupted previous run cannot make
      // this one fail. Both accounts are removed in `finally`.
      PLATFORM_ADMIN_USERNAME: USERNAME,
      PLATFORM_ADMIN_PASSWORD: PASSWORD,
      PLATFORM_ADMIN_RESET_PASSWORD: "1",
    },
    stdout: "pipe",
    stderr: "pipe",
  });

  const sql = postgres(DATABASE_URL, { max: 2, onnotice: () => {} });

  // The settings row is global, so remember what this database had before the
  // run and put it back afterwards; a smoke test must not flip a real switch.
  // The snapshot flag keeps `finally` from touching settings when the run never
  // reached the database.
  let snapshotTaken = false;
  let originalSettings:
    | {
        ai_enabled: boolean;
        ai_access: string;
        default_board_visibility: string;
        max_boards_per_account: number;
      }
    | undefined;

  try {
    await waitForServer();

    await sql`delete from platform_admins where username = ${SECOND_USERNAME}`;
    await sql`delete from users where email = ${AI_USER_EMAIL}`;

    originalSettings = (
      await sql`
        select ai_enabled, ai_access, default_board_visibility, max_boards_per_account
        from platform_settings where id = 'global'
      `
    )[0] as typeof originalSettings;
    snapshotTaken = true;

    const [aiUser] = await sql`
      insert into users (email, name)
      values (${AI_USER_EMAIL}, 'Smoke AI User')
      returning id
    `;
    assert(aiUser?.id, "a fixture account is available for the allow-list");

    // --- The door -------------------------------------------------------
    const anonymous = (await json("/api/admin/auth/me")) as {
      admin: unknown;
      available: boolean;
    };
    assert(anonymous.admin === null, "an anonymous caller is not an admin");
    assert(anonymous.available, "a seeded admin makes the door available");

    const noSession = await fetch(`${BASE}/api/admin/stats`);
    assert(noSession.status === 401, "stats require an admin session");

    const wrong = await fetch(`${BASE}/api/admin/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: USERNAME, password: "not-the-password" }),
    });
    assert(wrong.status === 401, "a wrong password is refused");

    const signIn = await fetch(`${BASE}/api/admin/auth/sign-in`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: USERNAME.toUpperCase(), password: PASSWORD }),
    });
    assert(signIn.status === 200, `sign-in returned ${signIn.status}`);

    const setCookie = signIn.headers.getSetCookie()[0];
    assert(setCookie, "sign-in sets a cookie");
    const cookie = setCookie.split(";")[0]!;
    assert(
      cookie.startsWith("qqdraw_admin_session="),
      `expected an admin cookie, got ${cookie.slice(0, 32)}`,
    );

    const me = (await json("/api/admin/auth/me", cookie)) as {
      admin: { id: string; username: string } | null;
    };
    assert(me.admin?.username === USERNAME, "username is case-insensitive");

    // --- Data -----------------------------------------------------------
    const stats = (await json("/api/admin/stats", cookie)) as {
      users: number;
      boards: number;
      admins: number;
    };
    assert(Number.isInteger(stats.users), "stats report an account count");
    assert(Number.isInteger(stats.boards), "stats report a board count");
    assert(stats.admins >= 1, "stats count administrators");

    // --- Analytics ------------------------------------------------------
    const analyticsUnauthed = await fetch(`${BASE}/api/admin/analytics`);
    assert(
      analyticsUnauthed.status === 401,
      "analytics require an admin session",
    );

    const analytics = (await json("/api/admin/analytics", cookie)) as {
      range: { from: string; to: string; days: number };
      series: {
        date: string;
        accounts: number;
        boards: number;
        signIns: number;
      }[];
      trends: Record<string, { current: number; previous: number }>;
      engagement: Record<string, number>;
      topOwners: unknown[];
      largestBoards: unknown[];
      generatedAt: string;
    };
    assert(analytics.range.days === 30, "analytics default to 30 days");
    assert(analytics.series.length === 30, "the series has one entry per day");
    assert(
      /^\d{4}-\d{2}-\d{2}$/.test(analytics.range.from) &&
        /^\d{4}-\d{2}-\d{2}$/.test(analytics.range.to),
      "the range is expressed as ISO days",
    );
    assert(
      analytics.series.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date)),
      "series days are ISO dates",
    );
    assert(
      analytics.series.every((day) =>
        [day.accounts, day.boards, day.signIns].every(
          (value) => Number.isInteger(value) && value >= 0,
        ),
      ),
      "series counts are non-negative integers",
    );
    assert(
      Object.values(analytics.trends).every(
        (value) =>
          Number.isInteger(value.current) &&
          Number.isInteger(value.previous),
      ),
      "every trend has both windows",
    );
    assert(
      Object.values(analytics.engagement).every((value) =>
        Number.isFinite(value),
      ),
      "engagement figures are numeric",
    );
    assert(Array.isArray(analytics.topOwners), "busiest owners is a list");
    assert(Array.isArray(analytics.largestBoards), "largest boards is a list");
    assert(
      !Number.isNaN(Date.parse(analytics.generatedAt)),
      "generatedAt is a timestamp",
    );

    const ranged = (await json(
      "/api/admin/analytics?from=2024-01-01&to=2024-01-07",
      cookie,
    )) as {
      range: { from: string; to: string; days: number };
      series: unknown[];
    };
    assert(
      ranged.range.from === "2024-01-01" &&
        ranged.range.to === "2024-01-07" &&
        ranged.range.days === 7,
      "from/to selects an inclusive range",
    );
    assert(ranged.series.length === 7, "the series follows the range length");

    const reversed = (await json(
      "/api/admin/analytics?from=2024-01-07&to=2024-01-01",
      cookie,
    )) as { range: { from: string; to: string; days: number } };
    assert(
      reversed.range.from === "2024-01-01" &&
        reversed.range.to === "2024-01-07",
      "a reversed range is swapped",
    );

    const capped = (await json(
      "/api/admin/analytics?from=2000-01-01",
      cookie,
    )) as {
      range: { from: string; to: string; days: number };
      series: unknown[];
    };
    assert(
      capped.range.days === 366 && capped.series.length === 366,
      "a runaway range is capped at 366 days",
    );

    const malformed = (await json(
      "/api/admin/analytics?from=not-a-day",
      cookie,
    )) as { range: { from: string; to: string; days: number } };
    assert(
      malformed.range.days === 30,
      "a malformed range falls back to 30 days",
    );

    const users = (await json(
      "/api/admin/users?page=1&pageSize=2",
      cookie,
    )) as {
      items: unknown[];
      total: number;
      page: number;
      pageSize: number;
    };
    assert(Array.isArray(users.items), "users is a list");
    assert(users.items.length <= 2, "pageSize caps the account page");
    assert(users.page === 1 && users.pageSize === 2, "pagination is echoed");
    assert(
      Number.isInteger(users.total) && users.total >= users.items.length,
      "the account total is a count",
    );

    const boards = (await json(
      "/api/admin/boards?page=1&pageSize=2",
      cookie,
    )) as {
      items: unknown[];
      total: number;
    };
    assert(Array.isArray(boards.items), "boards is a list");
    assert(boards.items.length <= 2, "pageSize caps the board page");

    const privateBoards = (await json(
      "/api/admin/boards?visibility=private&pageSize=5",
      cookie,
    )) as { items: { visibility: string }[] };
    assert(
      privateBoards.items.every((board) => board.visibility === "private"),
      "the visibility filter is applied",
    );

    const searched = (await json(
      `/api/admin/users?q=${encodeURIComponent("no-such-address")}`,
      cookie,
    )) as { items: unknown[]; total: number };
    assert(
      searched.items.length === 0 && searched.total === 0,
      "search filters the list",
    );

    // --- Settings -------------------------------------------------------
    const initial = (await json("/api/admin/settings", cookie)) as {
      settings: {
        aiEnabled: boolean;
        aiAccess: string;
        defaultBoardVisibility: string;
        maxBoardsPerAccount: number;
        agentAsksPerHour: number | null;
      };
      whitelist: unknown[];
      agentAsksPerHourDefault: number;
    };
    assert(typeof initial.settings.aiEnabled === "boolean", "aiEnabled is a boolean");
    assert(
      initial.settings.aiAccess === "everyone" ||
        initial.settings.aiAccess === "whitelist",
      "aiAccess is a known mode",
    );
    assert(Array.isArray(initial.whitelist), "the allow-list is a list");
    assert(
      Number.isInteger(initial.agentAsksPerHourDefault) &&
        initial.agentAsksPerHourDefault > 0,
      "the deployment turn budget is reported",
    );
    assert(
      initial.settings.agentAsksPerHour === null,
      "an untouched deployment follows its own budget",
    );

    const anonymousSettings = await fetch(`${BASE}/api/admin/settings`);
    assert(
      anonymousSettings.status === 401,
      "settings require an admin session",
    );

    const disable = await fetch(`${BASE}/api/admin/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ aiEnabled: false }),
    });
    assert(disable.status === 200, `disable returned ${disable.status}`);
    const disabled = (await disable.json()) as { aiEnabled: boolean };
    assert(disabled.aiEnabled === false, "the global switch turns off");

    const afterDisable = (await json("/api/admin/settings", cookie)) as {
      settings: { aiEnabled: boolean };
    };
    assert(afterDisable.settings.aiEnabled === false, "the switch is persisted");

    const enable = await fetch(`${BASE}/api/admin/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ aiEnabled: true }),
    });
    assert(enable.status === 200, "the switch turns back on");

    // The turn budget: set, persisted, and cleared back to the deployment
    // default. `null` has to survive the round trip — it is what "use the .env
    // value again" means.
    const setBudget = await fetch(`${BASE}/api/admin/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ agentAsksPerHour: 7 }),
    });
    assert(setBudget.status === 200, `budget set returned ${setBudget.status}`);
    const budgetSet = (await setBudget.json()) as {
      agentAsksPerHour: number | null;
    };
    assert(budgetSet.agentAsksPerHour === 7, "the turn budget is stored");

    const storedBudget = (await json("/api/admin/settings", cookie)) as {
      settings: { agentAsksPerHour: number | null };
    };
    assert(
      storedBudget.settings.agentAsksPerHour === 7,
      "the turn budget is persisted",
    );

    const refusedBudget = await fetch(`${BASE}/api/admin/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ agentAsksPerHour: 0 }),
    });
    assert(
      refusedBudget.status === 422,
      `a budget of zero is refused (got ${refusedBudget.status})`,
    );

    const clearBudget = await fetch(`${BASE}/api/admin/settings`, {
      method: "PATCH",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ agentAsksPerHour: null }),
    });
    assert(clearBudget.status === 200, "the budget can be cleared");
    const budgetCleared = (await clearBudget.json()) as {
      agentAsksPerHour: number | null;
    };
    assert(
      budgetCleared.agentAsksPerHour === null,
      "clearing returns the deployment default",
    );

    const added = await fetch(`${BASE}/api/admin/settings/ai/whitelist`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ email: AI_USER_EMAIL }),
    });
    assert(added.status === 201, `allow-list add returned ${added.status}`);

    // Adding twice is idempotent rather than an error.
    const reAdded = await fetch(`${BASE}/api/admin/settings/ai/whitelist`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ email: AI_USER_EMAIL }),
    });
    assert(reAdded.status === 201, "a repeated add is accepted");

    const listed = (await json("/api/admin/settings", cookie)) as {
      whitelist: { userId: string; email: string }[];
    };
    const entry = listed.whitelist.find((item) => item.email === AI_USER_EMAIL);
    assert(entry?.email === AI_USER_EMAIL, "the account is on the allow-list");
    assert(
      listed.whitelist.filter((item) => item.email === AI_USER_EMAIL).length === 1,
      "the allow-list holds the account once",
    );

    // Being listed is also the budget exemption, and `/me` is where a surface
    // learns it — the same answer the ask handler skips the budget on.
    const listedAi = await aiFor(AI_USER_EMAIL);
    if (listedAi) {
      assert(listedAi.allowed, "a listed account may use the agent");
      assert(
        listedAi.unlimitedTurns,
        "a listed account is not throttled by the hour",
      );
    }

    const unknownAccount = await fetch(
      `${BASE}/api/admin/settings/ai/whitelist`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ email: "no-such-account@example.com" }),
      },
    );
    assert(unknownAccount.status === 404, "unknown addresses are refused");

    const removed = await fetch(
      `${BASE}/api/admin/settings/ai/whitelist/${entry.userId}`,
      { method: "DELETE", headers: { cookie } },
    );
    assert(removed.status === 200, "the account can be removed");

    const afterRemove = (await json("/api/admin/settings", cookie)) as {
      whitelist: { userId: string }[];
    };
    assert(
      !afterRemove.whitelist.some((item) => item.userId === entry.userId),
      "the removed account is gone from the allow-list",
    );

    // Removal returns the account to the budget. Only the exemption is asserted:
    // whether it may ask at all still depends on the access mode.
    const unlistedAi = await aiFor(AI_USER_EMAIL);
    if (unlistedAi) {
      assert(
        !unlistedAi.unlimitedTurns,
        "removing the account puts it back on the hourly budget",
      );
    }

    const removedAgain = await fetch(
      `${BASE}/api/admin/settings/ai/whitelist/${entry.userId}`,
      { method: "DELETE", headers: { cookie } },
    );
    assert(removedAgain.status === 404, "removing twice is a not-found");

    // --- Administrators -------------------------------------------------
    const created = await fetch(`${BASE}/api/admin/admins`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        username: SECOND_USERNAME,
        password: SECOND_PASSWORD,
      }),
    });
    assert(created.status === 201, `create admin returned ${created.status}`);
    const second = (await created.json()) as { id: string };

    const duplicate = await fetch(`${BASE}/api/admin/admins`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({
        username: SECOND_USERNAME,
        password: SECOND_PASSWORD,
      }),
    });
    assert(duplicate.status === 409, "a duplicate username is refused");

    const selfRemoval = await fetch(`${BASE}/api/admin/admins/${me.admin.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    assert(selfRemoval.status === 400, "you cannot remove yourself");

    const removal = await fetch(`${BASE}/api/admin/admins/${second.id}`, {
      method: "DELETE",
      headers: { cookie },
    });
    assert(removal.status === 200, "another administrator can be removed");

    // --- Sign out -------------------------------------------------------
    const signOut = await fetch(`${BASE}/api/admin/auth/sign-out`, {
      method: "POST",
      headers: { cookie },
    });
    assert(signOut.status === 200, "sign-out succeeds");

    const after = (await json("/api/admin/auth/me", cookie)) as {
      admin: unknown;
    };
    assert(after.admin === null, "the revoked cookie is signed out");

    console.log("admin-smoke: all checks passed");
  } finally {
    // Leave no labelled fixture behind, whether the run passed or failed.
    try {
      await sql`delete from users where email = ${AI_USER_EMAIL}`;
      await sql`delete from platform_admins where username in (${USERNAME}, ${SECOND_USERNAME})`;

      if (snapshotTaken) {
        if (originalSettings) {
          await sql`
            update platform_settings set
              ai_enabled = ${originalSettings.ai_enabled},
              ai_access = ${originalSettings.ai_access},
              default_board_visibility = ${originalSettings.default_board_visibility},
              max_boards_per_account = ${originalSettings.max_boards_per_account},
              updated_at = now()
            where id = 'global'
          `;
        } else {
          await sql`delete from platform_settings where id = 'global'`;
        }
      }
    } finally {
      await sql.end({ timeout: 5 });
    }
    server.kill();
  }
}

await main();
