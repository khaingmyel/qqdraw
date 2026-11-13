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

  /**
   * Response headers for every route.
   *
   * Deliberately conservative: `frame-ancestors` and nosniff are the two that
   * matter for this product — a board link is shared widely and a canvas is worth
   * framing for clickjacking, and nothing here should ever be sniffed as
   * something other than what it is. A full `script-src` policy is left out on
   * purpose: the canvas ships a large inline-configured bundle and the theme is
   * bootstrapped by an inline script, so a policy written blind would either break
   * the app or be so loose it adds nothing.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=()",
          },
          ...(process.env.NODE_ENV === "production"
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=31536000; includeSubDomains",
                },
              ]
            : []),
        ],
      },
    ];
  },
};

export default nextConfig;
