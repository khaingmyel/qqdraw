import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { NextConfig } from "next";

/**
 * Env lives once, at the repo root. Next only loads `.env*` from the app
 * directory, so pull the root file in before the compiler reads
 * `NEXT_PUBLIC_*` (those are inlined at build time).
 *
 * `loadEnvFile` does not overwrite variables that are already set, so real
 * process env wins in production.
 */
function loadRootEnv(): void {
  const candidates = [
    // apps/web → <repo>/.env
    resolve(process.cwd(), "../../.env"),
    resolve(process.cwd(), ".env"),
  ];

  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      process.loadEnvFile(candidate);
    } catch {
      // Ignore malformed files; the app will fall back to its defaults.
    }
    return;
  }
}

loadRootEnv();

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
