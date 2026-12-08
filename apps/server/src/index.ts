import { cors } from "@elysiajs/cors";
import { Elysia } from "elysia";
import { ensureDefaultAdmin } from "./admin/seed.ts";
import { sql } from "./db/index.ts";
import { env } from "./env.ts";
import { roomRegistry } from "./realtime/rooms.ts";
import { realtime, startHeartbeat } from "./realtime/ws.ts";
import { adminRoutes } from "./routes/admin.ts";
import { accountRoutes } from "./routes/account.ts";
import { authRoutes } from "./routes/auth.ts";
import { boardRoutes } from "./routes/boards.ts";
import { recognitionRoutes } from "./routes/recognize.ts";

const base = new Elysia()
  .use(
    cors({
      origin: env.allowedOrigins,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
      // The session cookie has to survive localhost:3000 → localhost:3001.
      // In production the API sits under the web origin (docs/saas.md §5), so
      // this stops mattering there.
      credentials: true,
    }),
  )
  .use(authRoutes)
  .use(adminRoutes)
  .use(accountRoutes)
  .use(boardRoutes)
  .use(recognitionRoutes)
  .use(realtime);

/**
 * The OpenAPI page, which is a development surface and nothing else.
 *
 * Loaded through `import()` and kept in `devDependencies` so a production
 * deployment never resolves it: the plugin pulls a documentation UI and its
 * schema tooling into the process, and none of that is reachable by a request
 * here, so the smallest production dependency tree is the right one. The
 * dynamic import is also what makes that true rather than nominal — a static
 * import would resolve at boot whether the route was registered or not.
 *
 * The cast is because the plugin widens Elysia's generics rather than changing
 * any route: what is assigned is the same app with one more handler on it.
 */
let app = base;
if (!env.isProduction) {
  const { swagger } = await import("@elysiajs/swagger");
  app = base.use(
    swagger({
      path: "/docs",
      documentation: {
        info: {
          title: "qqdraw API",
          version: "0.1.0",
          description: "Boards and realtime collaboration for qqdraw.",
        },
      },
    }),
  ) as unknown as typeof base;
}

async function main() {
  try {
    await sql`select 1`;
  } catch (error) {
    console.error(
      "\nCannot reach Postgres. Start it with `bun run db:up` and check DATABASE_URL in the repo-root .env.\n",
    );
    console.error(error);
    process.exit(1);
  }

  // The default administrator is configured in env, created once, and never
  // silently overwritten. A failure here (usually: migrations not applied) must
  // not take the whole API down, so it warns and the dashboard renders its
  // "not configured" state instead.
  try {
    const seeded = await ensureDefaultAdmin();
    if (seeded.status !== "skipped") {
      console.log(`  platform admin   ${seeded.username} (${seeded.status})`);
    }
  } catch (error) {
    console.error(
      "\nCould not seed the platform administrator. Run `bun run db:migrate`, then restart.\n",
    );
    console.error(error);
  }

  app.listen(env.port);

  const heartbeat = startHeartbeat();

  console.log(`\n  qqdraw api   http://localhost:${env.port}`);
  console.log(`  websocket    ws://localhost:${env.port}/ws`);
  if (!env.isProduction) {
    console.log(`  api docs     http://localhost:${env.port}/docs`);
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received, flushing rooms…`);

    clearInterval(heartbeat);
    try {
      await roomRegistry.flushAll();
      await app.stop();
      await sql.end({ timeout: 5 });
    } catch (error) {
      console.error("Error during shutdown", error);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

void main();
