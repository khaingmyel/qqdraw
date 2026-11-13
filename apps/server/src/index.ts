import { cors } from "@elysiajs/cors";
import { swagger } from "@elysiajs/swagger";
import { Elysia } from "elysia";
import { sql } from "./db/index.ts";
import { env } from "./env.ts";
import { roomRegistry } from "./realtime/rooms.ts";
import { realtime, startHeartbeat } from "./realtime/ws.ts";
import { boardRoutes } from "./routes/boards.ts";

const base = new Elysia()
  .use(
    cors({
      origin: env.allowedOrigins,
      methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    }),
  )
  .use(boardRoutes)
  .use(realtime);

const app = env.isProduction
  ? base
  : base.use(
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
    );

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
