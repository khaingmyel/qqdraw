import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "drizzle-kit";

/**
 * Env lives once, at the repo root. `drizzle-kit` is always invoked through
 * `bun run db:*` inside `apps/server`, so `process.cwd()` is this package.
 */
for (const candidate of [
  resolve(process.cwd(), "../../.env"),
  resolve(process.cwd(), ".env"),
]) {
  if (!existsSync(candidate)) continue;
  try {
    process.loadEnvFile(candidate);
  } catch {
    // Fall through to the defaults below.
  }
  break;
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://qqdraw:qqdraw@localhost:5432/qqdraw",
  },
  strict: true,
  verbose: true,
});
