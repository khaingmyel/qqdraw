import { Elysia, t } from "elysia";
import { MAX_BOARD_TITLE_LENGTH } from "@qqdraw/shared";
import {
  boardOwner,
  createBoard,
  deleteBoard,
  getBoard,
  listBoards,
  renameBoard,
} from "../boards/service.ts";
import { sessionUser } from "../auth/session.ts";
import { roomRegistry } from "../realtime/rooms.ts";

const titleSchema = t.String({
  minLength: 1,
  maxLength: MAX_BOARD_TITLE_LENGTH,
});

/**
 * Creation tolerates an empty title: `normalizeTitle` falls back to
 * "Untitled board". Renaming, on the other hand, must say something.
 */
const createTitleSchema = t.String({ maxLength: MAX_BOARD_TITLE_LENGTH });

export const boardRoutes = new Elysia({ prefix: "/api", tags: ["boards"] })
  .get("/health", () => ({ ok: true, uptime: process.uptime() }), {
    detail: { summary: "Liveness probe" },
  })

  .get(
    "/boards",
    async ({ request, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to see your boards" });
      }
      return listBoards(user.id);
    },
    {
      detail: { summary: "List your boards, most recently updated first" },
    },
  )

  .post(
    "/boards",
    async ({ request, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to create a board" });
      }

      const board = await createBoard(body?.title, user.id);
      return status(201, board);
    },
    {
      body: t.Optional(
        t.Object({
          title: t.Optional(createTitleSchema),
        }),
      ),
      detail: { summary: "Create a board you own" },
    },
  )

  .get(
    "/boards/:id",
    async ({ params, status }) => {
      // Deliberately open: a board link is the invitation. Tenancy scopes the
      // gallery and the metadata writes, not who may look at a shared board.
      const board = await getBoard(params.id);
      if (!board) {
        return status(404, { error: "Board not found" });
      }
      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Fetch a single board (open by link)" },
    },
  )

  .patch(
    "/boards/:id",
    async ({ request, params, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to rename a board" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can rename this board" });
      }

      const board = await renameBoard(params.id, body.title);
      if (!board) {
        return status(404, { error: "Board not found" });
      }
      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ title: titleSchema }),
      detail: { summary: "Rename a board (owner only)" },
    },
  )

  .delete(
    "/boards/:id",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to delete a board" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can delete this board" });
      }

      // Drop the live room first so connected clients can't keep writing to a
      // board that no longer exists in Postgres.
      roomRegistry.drop(params.id);

      const deleted = await deleteBoard(params.id);
      if (!deleted) {
        return status(404, { error: "Board not found" });
      }
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Delete a board (owner only)" },
    },
  );
