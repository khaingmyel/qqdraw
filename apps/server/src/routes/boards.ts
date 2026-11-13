import { Elysia, t } from "elysia";
import {
  BOARD_VISIBILITIES,
  MAX_BOARD_TITLE_LENGTH,
} from "@qqdraw/shared";
import {
  acceptBoardInvite,
  addBoardMember,
  banBoardMember,
  boardAudience,
  boardForViewer,
  boardOwner,
  countBoardsOwnedBy,
  createBoard,
  createBoardInvite,
  deleteBoard,
  findBoardInvite,
  getBoard,
  isBoardBanned,
  listBoards,
  listBoardBans,
  listBoardInvites,
  listBoardMembers,
  removeBoardMember,
  revokeBoardInvite,
  unbanBoardMember,
  updateBoard,
  userByEmail,
  userById,
} from "../boards/service.ts";
import { sessionUser } from "../auth/session.ts";
import { env } from "../env.ts";
import { sendInviteMail } from "../mail/index.ts";
import {
  boardsCreatedLimit,
  invitesPerBoardLimit,
  invitesSentLimit,
  retryAfterLabel,
} from "../platform/limits.ts";
import { roomRegistry } from "../realtime/rooms.ts";
import { getPlatformSettings } from "../platform/settings.ts";

const titleSchema = t.String({
  minLength: 1,
  maxLength: MAX_BOARD_TITLE_LENGTH,
});

/**
 * Creation tolerates an empty title: `normalizeTitle` falls back to
 * "Untitled board". Renaming, on the other hand, must say something.
 */
const createTitleSchema = t.String({ maxLength: MAX_BOARD_TITLE_LENGTH });

const visibilitySchema = t.Union(
  BOARD_VISIBILITIES.map((value) => t.Literal(value)),
);

/**
 * An address, partly hidden.
 *
 * Enough to recognise your own mailbox and not enough to harvest a stranger's:
 * the invite token travels by email, so whoever holds it is usually the invitee,
 * but a forwarded link should not hand over the address it was sent to.
 */
function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at <= 0) return "***";

  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return `${local.slice(0, 1)}${local.length > 1 ? "***" : ""}@${domain}`;
}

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

      // Platform policy: an optional per-account cap, and the default visibility
      // for a board created without an explicit one. Both live in settings so an
      // operator can change them without a deploy.
      const settings = await getPlatformSettings();

      if (settings.maxBoardsPerAccount > 0) {
        const owned = await countBoardsOwnedBy(user.id);
        if (owned >= settings.maxBoardsPerAccount) {
          const limit = settings.maxBoardsPerAccount;
          return status(403, {
            error: `This platform allows ${limit} board${limit === 1 ? "" : "s"} per account. Delete one to make room.`,
          });
        }
      }

      // A burst ceiling on top of the stored cap: a cap of "none" is the default,
      // and even an uncapped account should not be able to make a thousand boards
      // in a minute.
      const quota = boardsCreatedLimit.take(user.id);
      if (!quota.allowed) {
        return status(429, {
          error: `That is ${quota.limit} new boards this hour — try again in ${retryAfterLabel(quota.retryAfterMs)}`,
        });
      }

      const board = await createBoard(
        body?.title,
        user.id,
        body?.visibility ?? settings.defaultBoardVisibility,
      );
      return status(201, board);
    },
    {
      body: t.Optional(
        t.Object({
          title: t.Optional(createTitleSchema),
          visibility: t.Optional(visibilitySchema),
        }),
      ),
      detail: { summary: "Create a board you own" },
    },
  )

  .get(
    "/boards/:id",
    async ({ request, params, status }) => {
      // Public boards are open by link, guests included. Private boards only
      // answer to their owner and invited members — and answer "not found" to
      // everyone else, so the endpoint cannot be used to discover them.
      const user = await sessionUser(request);
      const board = await boardForViewer(params.id, user?.id ?? null);

      if (!board) {
        return status(404, { error: "Board not found" });
      }
      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "Fetch a single board (open by link when public)" },
    },
  )

  .patch(
    "/boards/:id",
    async ({ request, params, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to change this board" });
      }

      if (body.title === undefined && body.visibility === undefined) {
        return status(400, { error: "Nothing to update" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, {
          error: "Only the owner can change this board",
        });
      }

      const board = await updateBoard(params.id, {
        title: body.title,
        visibility: body.visibility,
      });
      if (!board) {
        return status(404, { error: "Board not found" });
      }

      // Closing a board has to reach the people already inside it: a live room
      // keeps its own member list and would otherwise let a guest who joined
      // while the board was public keep drawing after it turned private.
      if (board.visibility === "private") {
        roomRegistry.evictExcept(params.id, await boardAudience(params.id));
      }

      // A rename has to reach them too, or the header keeps the old name until
      // the next reload. The room owns the broadcast; the row is already saved.
      if (body.title !== undefined) {
        roomRegistry.setTitle(params.id, board.title);
      }

      return board;
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({
        title: t.Optional(titleSchema),
        visibility: t.Optional(visibilitySchema),
      }),
      detail: { summary: "Rename or change visibility (owner only)" },
    },
  )

  // --- Members ---------------------------------------------------------
  // An invitation is a membership row, so inviting needs an account: a guest
  // has no id to grant. The emailed token that creates this row without the
  // owner knowing the address first is the next fit on this seam.

  .get(
    "/boards/:id/members",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to see the members" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can see the members" });
      }

      return listBoardMembers(params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "List the invited members of a board (owner only)" },
    },
  )

  .post(
    "/boards/:id/members",
    async ({ request, params, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to invite someone" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can invite people" });
      }

      const email = body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return status(400, { error: "Enter an email address" });
      }

      // An invitation is a mail send and a membership row, so it is bounded:
      // per person and per board. Without this, one owner could enumerate the
      // account table one address at a time and spend the deployment's mail
      // reputation doing it.
      const perPerson = invitesSentLimit.take(user.id);
      if (!perPerson.allowed) {
        return status(429, {
          error: `That is ${perPerson.limit} invitations this hour — try again in ${retryAfterLabel(perPerson.retryAfterMs)}`,
        });
      }
      const perBoard = invitesPerBoardLimit.take(params.id);
      if (!perBoard.allowed) {
        return status(429, {
          error: `This board has sent ${perBoard.limit} invitations this hour — try again in ${retryAfterLabel(perBoard.retryAfterMs)}`,
        });
      }

      const account = await userByEmail(email);

      if (account?.id === owner.ownerId) {
        return status(400, { error: "The owner is already on the board" });
      }

      // A blocked account has to be unblocked first: silently lifting the ban by
      // inviting them again would make "block" a suggestion.
      if (account && (await isBoardBanned(params.id, account.id))) {
        return status(409, { error: "That account is blocked from this board" });
      }

      // An existing account joins immediately; an unknown address gets a link.
      // Both end up in `board_members`, which is the only access rule.
      if (account) {
        await addBoardMember(params.id, account.id);

        return status(201, {
          status: "member" as const,
          member: {
            userId: account.id,
            name: account.name,
            email: account.email,
            avatarUrl: account.avatarUrl,
            role: "member" as const,
            addedAt: new Date().toISOString(),
          },
        });
      }

      const board = await getBoard(params.id);
      const invite = await createBoardInvite({
        boardId: params.id,
        email,
        invitedBy: user.id,
      });

      const url = `${env.webUrl}/invite/${invite.token}`;
      const { delivered } = await sendInviteMail({
        to: email,
        boardTitle: board?.title ?? "a board",
        inviterName: user.name,
        url,
        expiresAt: invite.expiresAt,
      });

      return status(201, {
        status: "invited" as const,
        email,
        expiresAt: invite.expiresAt,
        url,
        delivered,
      });
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ email: t.String({ minLength: 3, maxLength: 320 }) }),
      detail: {
        summary: "Grant access by email, or send an invite link (owner only)",
      },
    },
  )

  .delete(
    "/boards/:id/members/:userId",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to remove someone" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can remove people" });
      }

      const removed = await removeBoardMember(params.id, params.userId);
      if (!removed) {
        return status(404, { error: "Not a member of this board" });
      }

      // A private board must not keep serving someone who was just removed.
      // Public boards admit them by link anyway, so there is nothing to evict.
      const board = await getBoard(params.id);
      if (board?.visibility === "private") {
        roomRegistry.evictExcept(params.id, await boardAudience(params.id));
      }

      return { ok: true };
    },
    {
      params: t.Object({ id: t.String(), userId: t.String() }),
      detail: { summary: "Remove an invited member (owner only)" },
    },
  )

  .post(
    "/boards/:id/kick",
    async ({ request, params, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to remove someone" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can remove people" });
      }
      if (body.userId === user.id) {
        return status(400, { error: "You cannot remove yourself" });
      }

      // A kick is a disconnect, not a revocation: the membership row stays, so
      // the person can rejoin by reloading. Client-side, 4409 stops the
      // reconnect loop so this is visible rather than instant.
      roomRegistry.evictUser(params.id, body.userId);
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ userId: t.String() }),
      detail: { summary: "Disconnect someone from the room (owner only)" },
    },
  )

  .post(
    "/boards/:id/bans",
    async ({ request, params, body, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to block someone" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can block people" });
      }

      const account = await userById(body.userId);
      if (!account) {
        return status(404, { error: "No such account" });
      }
      if (account.id === owner.ownerId) {
        return status(400, { error: "The owner cannot be blocked" });
      }

      // A ban outranks the link: it removes the membership row and answers
      // "not found" from then on, even on a public board.
      await banBoardMember(params.id, account.id);
      roomRegistry.evictUser(
        params.id,
        account.id,
        4403,
        "You no longer have access to this board",
      );

      return { ok: true };
    },
    {
      params: t.Object({ id: t.String() }),
      body: t.Object({ userId: t.String() }),
      detail: { summary: "Block an account from a board (owner only)" },
    },
  )

  .get(
    "/boards/:id/bans",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to see the blocked accounts" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can see the blocked accounts" });
      }

      return listBoardBans(params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "List the blocked accounts of a board (owner only)" },
    },
  )

  .delete(
    "/boards/:id/bans/:userId",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to unblock someone" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can unblock people" });
      }

      const removed = await unbanBoardMember(params.id, params.userId);
      if (!removed) {
        return status(404, { error: "That account is not blocked" });
      }

      // Unblocking does not re-grant access: the link works again on a public
      // board, and on a private one the owner has to invite them.
      return { ok: true };
    },
    {
      params: t.Object({ id: t.String(), userId: t.String() }),
      detail: { summary: "Lift a block (owner only)" },
    },
  )

  .get(
    "/boards/:id/invites",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to see the invitations" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can see the invitations" });
      }

      return listBoardInvites(params.id);
    },
    {
      params: t.Object({ id: t.String() }),
      detail: { summary: "List pending invitations (owner only)" },
    },
  )

  .delete(
    "/boards/:id/invites/:inviteId",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to revoke an invitation" });
      }

      const owner = await boardOwner(params.id);
      if (!owner) {
        return status(404, { error: "Board not found" });
      }
      if (owner.ownerId !== user.id) {
        return status(403, { error: "Only the owner can revoke invitations" });
      }

      const revoked = await revokeBoardInvite(params.id, params.inviteId);
      if (!revoked) {
        return status(404, { error: "No such invitation" });
      }

      return { ok: true };
    },
    {
      params: t.Object({ id: t.String(), inviteId: t.String() }),
      detail: { summary: "Revoke a pending invitation (owner only)" },
    },
  )

  // --- Redeeming an invitation ------------------------------------------
  // Public by token: the link is the credential, and the email it was sent to
  // is the second factor. Nothing here needs a session until acceptance.

  .get(
    "/invites/:token",
    async ({ request, params, status }) => {
      const invite = await findBoardInvite(params.token);
      if (!invite) {
        return status(404, { error: "Invitation not found" });
      }

      // The page has to say whether this link is for the signed-in person, but
      // it must not publish the address the link was sent to: a forwarded
      // invitation should teach its holder enough to recognise the mailbox, not
      // enough to harvest it. So the address is masked here and the question is
      // answered here, by the same authority that will accept the link.
      const viewer = await sessionUser(request);
      const forYou =
        viewer !== null &&
        viewer.email.trim().toLowerCase() === invite.email.trim().toLowerCase();

      return {
        boardId: invite.boardId,
        boardTitle: invite.boardTitle,
        email: maskEmail(invite.email),
        forYou,
        expiresAt: invite.expiresAt,
      };
    },
    {
      params: t.Object({ token: t.String() }),
      detail: { summary: "Look up an invitation by its token" },
    },
  )

  .post(
    "/invites/:token/accept",
    async ({ request, params, status }) => {
      const user = await sessionUser(request);
      if (!user) {
        return status(401, { error: "Sign in to accept this invitation" });
      }

      const result = await acceptBoardInvite(params.token, user);

      if (!result.ok) {
        if (result.reason === "email") {
          return status(403, {
            error: "This invitation was sent to a different email address",
          });
        }
        if (result.reason === "banned") {
          return status(403, { error: "You are blocked from this board" });
        }
        return status(404, { error: "Invitation not found" });
      }

      return { boardId: result.boardId };
    },
    {
      params: t.Object({ token: t.String() }),
      detail: { summary: "Accept an invitation as the signed-in account" },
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
