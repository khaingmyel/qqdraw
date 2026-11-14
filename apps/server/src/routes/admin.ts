import { Elysia, t } from "elysia";
import { MAX_AGENT_ASKS_PER_HOUR, type AdminMeResponse } from "@qqdraw/shared";
import {
  ADMIN_SESSION_COOKIE,
  authenticateAdmin,
  clearAdminSessionCookie,
  clearSignInFailures,
  createAdminSession,
  pause,
  recordSignInFailure,
  revokeAdminSession,
  sessionAdmin,
  setAdminSessionCookie,
  setLastLogin,
  signInCooldownFor,
  signInDelayFor,
  toPlatformAdmin,
} from "../admin/auth.ts";
import { adminAnalytics } from "../admin/analytics.ts";
import {
  adminStats,
  countPlatformAdmins,
  createPlatformAdmin,
  deletePlatformAdmin,
  listAdminBoards,
  listAdminUsers,
  listPlatformAdmins,
} from "../admin/service.ts";
import { boardIdsOwnedBy, deleteAccount } from "../account/service.ts";
import { readCookie } from "../auth/session.ts";
import {
  boardAudience,
  deleteBoard,
  updateBoard,
  userByEmail,
} from "../boards/service.ts";
import { env } from "../env.ts";
import {
  addAiWhitelistUser,
  getPlatformSettings,
  listAiWhitelist,
  removeAiWhitelistUser,
  updatePlatformSettings,
} from "../platform/settings.ts";
import { roomRegistry } from "../realtime/rooms.ts";

/**
 * The platform-administration API.
 *
 * A separate door from `/api/auth`: admin sessions are a different cookie and a
 * different table, so nothing here can be reached with a board account and
 * nothing here leaks into a board. Every route except the three under
 * `/auth` re-reads the session and returns 401 without it; there is no
 * middleware ordering to get wrong.
 *
 * The dashboard is not a second product surface — it moderates the one that
 * exists: accounts, boards and who may administrate.
 */

const usernameSchema = t.String({
  minLength: 3,
  maxLength: 64,
  pattern: "^[A-Za-z0-9][A-Za-z0-9._-]*$",
});

const passwordSchema = t.String({ minLength: 8, maxLength: 200 });

const visibilitySchema = t.Union([
  t.Literal("public"),
  t.Literal("private"),
]);

export const adminRoutes = new Elysia({ prefix: "/api/admin", tags: ["admin"] })
  .get(
    "/auth/me",
    async ({ request }): Promise<AdminMeResponse> => {
      const admin = await sessionAdmin(request);
      // A signed-in admin is proof enough; only an anonymous caller costs a
      // count, and only to explain an unconfigured server honestly.
      const available =
        admin !== null ||
        env.platformAdminEnabled ||
        (await countPlatformAdmins()) > 0;

      return { admin, available };
    },
    {
      detail: { summary: "Current platform administrator, if any" },
    },
  )

  .post(
    "/auth/sign-in",
    async ({ request, body, cookie, status, set }) => {
      // A pause that grows with the failures behind this username. It is a delay
      // rather than a refusal: an attacker who knows an administrator's name must
      // not be able to lock them out of their own dashboard just by guessing.
      await pause(signInDelayFor(body.username));

      const row = await authenticateAdmin(body.username, body.password);
      if (!row) {
        recordSignInFailure(body.username);

        // Say how long the pause will be next time, so a client can back off on
        // its own rather than discovering it through slower responses.
        const cooldown = signInCooldownFor(body.username);
        if (cooldown > 0) {
          set.headers["retry-after"] = String(Math.ceil(cooldown / 1000));
        }

        // One message for both cases: an unknown username must not read
        // differently from a wrong password.
        return status(401, { error: "Invalid username or password" });
      }

      clearSignInFailures(body.username);
      const session = await createAdminSession(
        row.id,
        request.headers.get("user-agent"),
      );
      setAdminSessionCookie(cookie, session.token, session.maxAge);
      await setLastLogin(row.id);

      return { admin: toPlatformAdmin(row) };
    },
    {
      body: t.Object({
        username: t.String({ minLength: 1, maxLength: 64 }),
        password: t.String({ minLength: 1, maxLength: 200 }),
      }),
      detail: { summary: "Sign in as a platform administrator" },
    },
  )

  .post(
    "/auth/sign-out",
    async ({ request, cookie }) => {
      const token = readCookie(request, ADMIN_SESSION_COOKIE);
      if (token) await revokeAdminSession(token);
      clearAdminSessionCookie(cookie);
      return { ok: true };
    },
    {
      detail: { summary: "Revoke this administrator session" },
    },
  )

  // --- Overview ---------------------------------------------------------

  .get(
    "/stats",
    async ({ request, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return adminStats();
    },
    {
      detail: { summary: "Platform-wide counts for the overview strip" },
    },
  )

  .get(
    "/analytics",
    async ({ request, query, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return adminAnalytics(query.from, query.to);
    },
    {
      query: t.Object({
        from: t.Optional(t.String({ maxLength: 10 })),
        to: t.Optional(t.String({ maxLength: 10 })),
      }),
      detail: {
        summary:
          "Derived activity for an inclusive `from`/`to` UTC day range; defaults to the last 30 days, capped at 366",
      },
    },
  )

  // --- Accounts ---------------------------------------------------------

  .get(
    "/users",
    async ({ request, query, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return listAdminUsers({
        query: query.q,
        page: query.page,
        pageSize: query.pageSize,
      });
    },
    {
      query: t.Object({
        q: t.Optional(t.String({ maxLength: 100 })),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        pageSize: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
      }),
      detail: {
        summary: "List accounts, newest first; `q` matches email or name",
      },
    },
  )

  .delete(
    "/users/:id",
    async ({ request, params, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      // Drop the owner's live rooms first: the account's boards are removed by
      // cascade, and a room whose rows are gone would keep accepting draws until
      // its next flush failed.
      for (const boardId of await boardIdsOwnedBy(params.id)) {
        roomRegistry.drop(boardId);
      }

      const removed = await deleteAccount(params.id);
      if (!removed) return status(404, { error: "Account not found" });
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Delete an account and everything it owns" },
    },
  )

  // --- Boards -----------------------------------------------------------

  .get(
    "/boards",
    async ({ request, query, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return listAdminBoards({
        query: query.q,
        page: query.page,
        pageSize: query.pageSize,
        visibility: query.visibility,
      });
    },
    {
      query: t.Object({
        q: t.Optional(t.String({ maxLength: 100 })),
        page: t.Optional(t.Numeric({ minimum: 1 })),
        pageSize: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
        visibility: t.Optional(visibilitySchema),
      }),
      detail: {
        summary: "List boards across accounts; `q` matches title or owner",
      },
    },
  )

  .patch(
    "/boards/:id",
    async ({ request, params, body, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      const board = await updateBoard(params.id, {
        visibility: body.visibility,
      });
      if (!board) return status(404, { error: "Board not found" });

      // Closing a board must reach its live room, exactly as the owner path
      // does: otherwise a guest who is already inside keeps drawing.
      if (board.visibility === "private") {
        roomRegistry.evictExcept(
          params.id,
          await boardAudience(params.id),
        );
      }

      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ visibility: visibilitySchema }),
      detail: { summary: "Change a board's visibility (administrator)" },
    },
  )

  .delete(
    "/boards/:id",
    async ({ request, params, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      // Drop the live room before the row so connected clients cannot keep
      // flushing a board that no longer exists.
      roomRegistry.drop(params.id);

      const removed = await deleteBoard(params.id);
      if (!removed) return status(404, { error: "Board not found" });
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Delete a board (administrator)" },
    },
  )

  // --- Administrators ---------------------------------------------------

  .get(
    "/admins",
    async ({ request, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return listPlatformAdmins();
    },
    {
      detail: { summary: "List platform administrators" },
    },
  )

  .post(
    "/admins",
    async ({ request, body, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      const admin = await createPlatformAdmin(body.username, body.password);
      if (!admin) {
        return status(409, { error: "That username is already taken" });
      }
      return status(201, admin);
    },
    {
      body: t.Object({
        username: usernameSchema,
        password: passwordSchema,
      }),
      detail: { summary: "Create another platform administrator" },
    },
  )

  .delete(
    "/admins/:id",
    async ({ request, params, status }) => {
      const current = await sessionAdmin(request);
      if (!current) {
        return status(401, { error: "Sign in as an administrator" });
      }

      // Two guards keep the door from being locked from the inside: you cannot
      // remove the session you are using, and the last administrator cannot be
      // removed at all. The second guard is also in the statement itself, so two
      // concurrent removals cannot both see two admins and delete both.
      if (current.id === params.id) {
        return status(400, {
          error: "You cannot remove the account you are signed in with",
        });
      }

      const removed = await deletePlatformAdmin(params.id);
      if (removed === "last-admin") {
        return status(400, {
          error: "At least one platform administrator must remain",
        });
      }
      if (removed === "missing") {
        return status(404, { error: "Administrator not found" });
      }
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Remove another platform administrator" },
    },
  )

  // --- Settings ---------------------------------------------------------

  .get(
    "/settings",
    async ({ request, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      const [settings, whitelist] = await Promise.all([
        getPlatformSettings(),
        listAiWhitelist(),
      ]);
      // The deployment's own budget, so the form can say what `null` means.
      return { settings, whitelist, agentAsksPerHourDefault: env.agentAsksPerHour };
    },
    {
      detail: { summary: "Platform settings and the agent allow-list" },
    },
  )

  .patch(
    "/settings",
    async ({ request, body, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }
      return updatePlatformSettings(body);
    },
    {
      body: t.Object({
        aiEnabled: t.Optional(t.Boolean()),
        aiAccess: t.Optional(
          t.Union([t.Literal("everyone"), t.Literal("whitelist")]),
        ),
        defaultBoardVisibility: t.Optional(visibilitySchema),
        maxBoardsPerAccount: t.Optional(
          t.Integer({ minimum: 0, maximum: 100_000 }),
        ),
        // `null` is a real value here: it clears an administrator's budget and
        // returns the deployment to its own default. `minimum: 1` because a
        // budget of zero would refuse every turn forever with no way to notice,
        // and `0` already means "unlimited" for boards — reusing it for a
        // different meaning in the same form is how a toggle gets mistyped.
        agentAsksPerHour: t.Optional(
          t.Union([
            t.Integer({ minimum: 1, maximum: MAX_AGENT_ASKS_PER_HOUR }),
            t.Null(),
          ]),
        ),
      }),
      detail: { summary: "Update platform settings" },
    },
  )

  .post(
    "/settings/ai/whitelist",
    async ({ request, body, status }) => {
      const admin = await sessionAdmin(request);
      if (!admin) {
        return status(401, { error: "Sign in as an administrator" });
      }

      const account = await userByEmail(body.email);
      if (!account) {
        return status(404, { error: "No account uses that email address" });
      }

      await addAiWhitelistUser(account.id, admin.id);
      return status(201, { ok: true });
    },
    {
      body: t.Object({
        email: t.String({ minLength: 3, maxLength: 254 }),
      }),
      detail: { summary: "Allow an account to use the agent" },
    },
  )

  .delete(
    "/settings/ai/whitelist/:userId",
    async ({ request, params, status }) => {
      if (!(await sessionAdmin(request))) {
        return status(401, { error: "Sign in as an administrator" });
      }

      const removed = await removeAiWhitelistUser(params.userId);
      if (!removed) {
        return status(404, { error: "That account is not on the list" });
      }
      return { ok: true };
    },
    {
      params: t.Object({ userId: t.String() }),
      detail: { summary: "Remove an account from the agent allow-list" },
    },
  );
