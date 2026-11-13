import { eq } from "drizzle-orm";
import { db } from "../db/index.ts";
import { platformAdmins } from "../db/schema.ts";
import { env } from "../env.ts";
import { hashPassword, normalizeUsername } from "./auth.ts";

/**
 * The default platform administrator, from the environment.
 *
 * Runs on boot (in `index.ts`) and from `bun run admin:seed`. It is idempotent
 * and create-only: a normal boot never overwrites a password that was changed
 * after the seed, because resetting a credential should be a deliberate act.
 * `PLATFORM_ADMIN_RESET_PASSWORD=1` is that act.
 *
 * Returns what it did so the script can say so; the boot path ignores it.
 */
export type SeedResult =
  | { status: "skipped" }
  | { status: "created"; username: string }
  | { status: "reset"; username: string }
  | { status: "present"; username: string };

export async function ensureDefaultAdmin(): Promise<SeedResult> {
  if (!env.platformAdminEnabled) return { status: "skipped" };

  const username = normalizeUsername(env.platformAdminUsername);

  const [existing] = await db
    .select({ id: platformAdmins.id })
    .from(platformAdmins)
    .where(eq(platformAdmins.username, username));

  if (!existing) {
    await db
      .insert(platformAdmins)
      .values({
        username,
        passwordHash: await hashPassword(env.platformAdminPassword),
      })
      // Two replicas booting at once both reach here; one wins and the other
      // reads the row on its next sign-in. Not an error.
      .onConflictDoNothing({ target: platformAdmins.username });

    return { status: "created", username };
  }

  if (env.platformAdminResetPassword) {
    await db
      .update(platformAdmins)
      .set({
        passwordHash: await hashPassword(env.platformAdminPassword),
        updatedAt: new Date(),
      })
      .where(eq(platformAdmins.id, existing.id));

    return { status: "reset", username };
  }

  return { status: "present", username };
}
