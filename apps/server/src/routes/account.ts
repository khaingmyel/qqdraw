import { Elysia } from "elysia";
import {
  boardIdsOwnedBy,
  deleteAccount,
  exportAccount,
} from "../account/service.ts";
import {
  clearSessionCookie,
  revokeAllSessions,
  sessionUser,
} from "../auth/session.ts";
import { roomRegistry } from "../realtime/rooms.ts";

/**
 * The account's own door.
 *
 * Everything here answers for the signed-in account and nothing else: no route
 * takes an id, so there is no id to tamper with. The platform administrator's
 * equivalents stay under `/api/admin`, behind a different cookie.
 */
export const accountRoutes = new Elysia({ prefix: "/api", tags: ["account"] })
  .get(
    "/account/export",
    async ({ request, status }) => {
      const user = await sessionUser(request);
      if (!user) return status(401, { error: "Sign in to export your data" });

      const data = await exportAccount(user.id);
      if (!data) return status(404, { error: "Account not found" });

      // A file, not a JSON response a browser would try to render: the point of
      // an export is that it leaves the service in one piece.
      return new Response(JSON.stringify(data, null, 2), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "content-disposition": `attachment; filename="qqdraw-export-${data.exportedAt.slice(0, 10)}.json"`,
          "cache-control": "no-store",
        },
      });
    },
    {
      detail: { summary: "Download everything the account owns, as JSON" },
    },
  )

  .post(
    "/account/sign-out-everywhere",
    async ({ request, cookie, status }) => {
      const user = await sessionUser(request);
      if (!user) return status(401, { error: "Sign in to sign out" });

      await revokeAllSessions(user.id);
      clearSessionCookie(cookie);
      return { ok: true as const };
    },
    {
      detail: { summary: "Revoke every session of this account, including this one" },
    },
  )

  .delete(
    "/account",
    async ({ request, cookie, status }) => {
      const user = await sessionUser(request);
      if (!user) return status(401, { error: "Sign in to delete your account" });

      // Drop the live rooms first: the boards go by cascade, and a room whose
      // rows are gone would keep accepting draws until its next flush failed.
      for (const boardId of await boardIdsOwnedBy(user.id)) {
        roomRegistry.drop(boardId);
      }

      const removed = await deleteAccount(user.id);
      if (!removed) return status(404, { error: "Account not found" });

      clearSessionCookie(cookie);
      return { ok: true as const };
    },
    {
      detail: { summary: "Delete this account and everything it owns" },
    },
  );
