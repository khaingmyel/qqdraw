/**
 * The board service's public surface.
 *
 * The implementation is split by responsibility — metadata and ownership,
 * membership and access, the scene and its blobs, annotations, invitations —
 * and re-exported here. Callers keep importing this one module, so the split is
 * an implementation detail rather than an API change. Shared helpers live in
 * `shared.ts` so the pieces never have to import from here.
 */

export { isUuid, normalizeTitle } from "./shared.ts";

export {
  boardHostName,
  boardOwner,
  countBoardsOwnedBy,
  createBoard,
  deleteBoard,
  getBoard,
  listBoards,
  updateBoard,
} from "./queries.ts";

export {
  addBoardMember,
  banBoardMember,
  boardAudience,
  boardForViewer,
  isBoardBanned,
  isBoardMember,
  listBoardBans,
  listBoardMembers,
  removeBoardMember,
  unbanBoardMember,
  userByEmail,
  userById,
} from "./members.ts";

export {
  loadScene,
  reconcileBoardFiles,
  saveScene,
} from "./scene-store.ts";

export {
  listFileIds,
  removeBlobIfUnreferenced,
  saveFiles,
} from "./files.ts";

export {
  deleteComments,
  loadAnnotations,
  loadChatPage,
  saveChatMessage,
  saveComment,
  saveCommentResolved,
} from "./annotations.ts";

export {
  acceptBoardInvite,
  createBoardInvite,
  findBoardInvite,
  listBoardInvites,
  revokeBoardInvite,
} from "./invites.ts";

export type { AcceptInviteResult } from "./invites.ts";
