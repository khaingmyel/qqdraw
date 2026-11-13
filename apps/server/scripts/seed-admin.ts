/**
 * Seeds the default platform administrator from the environment.
 *
 *   bun run admin:seed        # from the repo root
 *   bun run --cwd apps/server admin:seed
 *
 * Reads PLATFORM_ADMIN_USERNAME and PLATFORM_ADMIN_PASSWORD (plus
 * PLATFORM_ADMIN_RESET_PASSWORD=1 to rewrite an existing password) from the
 * root `.env`, exactly as the API does. Safe to run repeatedly — it only creates
 * the account when it is missing unless a reset was asked for.
 */
import { sql } from "../src/db/index.ts";
import { ensureDefaultAdmin } from "../src/admin/seed.ts";

const result = await ensureDefaultAdmin();

switch (result.status) {
  case "skipped":
    console.error(
      "No platform admin configured. Set PLATFORM_ADMIN_USERNAME and PLATFORM_ADMIN_PASSWORD in the repo-root .env.",
    );
    await sql.end({ timeout: 5 });
    process.exit(1);
    break;
  case "created":
    console.log(`Platform admin created: ${result.username}`);
    break;
  case "reset":
    console.log(`Platform admin password reset: ${result.username}`);
    break;
  case "present":
    console.log(
      `Platform admin already exists: ${result.username} (pass PLATFORM_ADMIN_RESET_PASSWORD=1 to reset)`,
    );
    break;
}

await sql.end({ timeout: 5 });
process.exit(0);
