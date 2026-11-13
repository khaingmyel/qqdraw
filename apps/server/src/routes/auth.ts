import { Elysia, t } from "elysia";
import type { MeResponse } from "@qqdraw/shared";
import {
  SESSION_COOKIE,
  clearSessionCookie,
  createSession,
  findOrCreateDevUser,
  readCookie,
  revokeSession,
  sessionUser,
  setSessionCookie,
} from "../auth/session.ts";
import { env } from "../env.ts";

/**
 * Sign-in, sign-out, and "who am I".
 *
 * Phase 0 ships the dev form only: it exists so the product can be used and
 * tested before a Google OAuth client exists, and it is refused in production
 * whatever the env file says. Phase 1 adds `/auth/google` beside it, returning
 * the same `{ user }` and setting the same cookie, so the web app only learns
 * that a new method appeared.
 */
export const authRoutes = new Elysia({ prefix: "/api", tags: ["auth"] })
  .get(
    "/auth/me",
    async ({ request }): Promise<MeResponse> => {
      const user = await sessionUser(request);
      // The gallery renders whichever buttons this reports, so a disabled dev
      // sign-in is invisible rather than a 404 behind a form that looks real.
      return { user, methods: { dev: env.authDevEnabled } };
    },
    {
      detail: { summary: "Current account, and the available sign-in methods" },
    },
  )

  .post(
    "/auth/dev",
    async ({ request, body, cookie, status }) => {
      // Not 403: outside development this route should not exist at all.
      if (!env.authDevEnabled) {
        return status(404, { error: "Not found" });
      }

      const email = body?.email?.trim() || "dev@qqdraw.local";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return status(400, { error: "Enter an email address" });
      }

      const user = await findOrCreateDevUser(email, body?.name ?? "");
      const session = await createSession(
        user.id,
        request.headers.get("user-agent"),
      );
      setSessionCookie(cookie, session.token, session.maxAge);

      return { user };
    },
    {
      body: t.Optional(
        t.Object({
          email: t.Optional(t.String({ maxLength: 254 })),
          name: t.Optional(t.String({ maxLength: 48 })),
        }),
      ),
      detail: { summary: "Development sign-in (disabled in production)" },
    },
  )

  .post(
    "/auth/sign-out",
    async ({ request, cookie }) => {
      const token = readCookie(request, SESSION_COOKIE);
      if (token) await revokeSession(token);
      clearSessionCookie(cookie);
      return { ok: true };
    },
    { detail: { summary: "Revoke this session" } },
  );
