import { Elysia, t } from "elysia";
import { MAX_BOARD_TITLE_LENGTH } from "@qqdraw/shared";
import {
  createBoard,
  deleteBoard,
  getBoard,
  listBoards,
  renameBoard,
} from "../boards/service.ts";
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

  .get("/boards", () => listBoards(), {
    detail: { summary: "List boards, most recently updated first" },
  })

  .post(
    "/boards",
    async ({ body, status }) => {
      const board = await createBoard(body?.title);
      return status(201, board);
    },
    {
      body: t.Optional(
        t.Object({
          title: t.Optional(createTitleSchema),
        }),
      ),
      detail: { summary: "Create a board" },
    },
  )

  .get(
    "/boards/:id",
    async ({ params, status }) => {
      const board = await getBoard(params.id);
      if (!board) {
        return status(404, { error: "Board not found" });
      }
      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Fetch a single board" },
    },
  )

  .patch(
    "/boards/:id",
    async ({ params, body, status }) => {
      const board = await renameBoard(params.id, body.title);
      if (!board) {
        return status(404, { error: "Board not found" });
      }
      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ title: titleSchema }),
      detail: { summary: "Rename a board" },
    },
  )

  .delete(
    "/boards/:id",
    async ({ params, status }) => {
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
      detail: { summary: "Delete a board" },
    },
  );
