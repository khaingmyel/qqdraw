"use client";

import {
  initialsFor,
  presenceColorForId,
  type BoardBan,
  type BoardMember,
  type JoinRequest,
  type Peer,
  type PendingInvite,
} from "@qqdraw/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, clientApi } from "@/lib/api";
import { shareLink } from "@/lib/share";

function PeopleGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <path d="M16 5.6a3 3 0 0 1 0 5.6M17.5 14.4c2 .7 3.4 2.3 3.4 4.6" />
    </svg>
  );
}

function Avatar({ id, name }: { id: string; name: string }) {
  const { background, stroke } = presenceColorForId(id);
  return (
    <span
      aria-hidden="true"
      className="presence-avatar grid size-6 shrink-0 place-items-center rounded-full border text-[9px] font-semibold tracking-wide uppercase"
      style={{
        backgroundColor: background,
        color: stroke,
        borderColor: `${stroke}59`,
      }}
    >
      {initialsFor(name)}
    </span>
  );
}

const TINY_BUTTON =
  "rounded-[3px] px-1 py-0.5 text-[10px] leading-none text-muted transition-colors hover:bg-surface-active hover:text-ink";

/**
 * The one place that answers "who is on this board" — access and presence in
 * the same list, which is why the header no longer carries a second set of
 * avatar chips.
 *
 * Access comes from the member list (owner only: it is the access rule). Peers
 * come from the live room, guests included, so the panel also shows people who
 * are drawing right now but were never invited.
 */
export function MembersPanel({
  boardId,
  ownerId,
  canManage,
  peers,
  selfUserId,
  isGuest,
  followingUserId,
  onFollowUser,
  onRenameSelf,
  selfName,
  requests,
  onApproveGuest,
  onDenyGuest,
}: {
  boardId: string;
  ownerId: string | null;
  canManage: boolean;
  peers: Peer[];
  selfUserId: string | null;
  /** Guests may rename themselves; a signed-in name comes from the account. */
  isGuest: boolean;
  followingUserId: string | null;
  onFollowUser: (userId: string) => void;
  onRenameSelf: (name: string) => void;
  selfName: string;
  /** Guests at the door, newest last. Only the owner is ever sent any. */
  requests: JoinRequest[];
  onApproveGuest: (socketId: string) => void;
  onDenyGuest: (socketId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [members, setMembers] = useState<BoardMember[] | null>(null);
  const [invites, setInvites] = useState<PendingInvite[] | null>(null);
  const [bans, setBans] = useState<BoardBan[] | null>(null);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  /** The link for the invitation just created, when mail is not configured. */
  const [lastInvite, setLastInvite] = useState<{
    url: string;
    email: string;
    delivered: boolean;
  } | null>(null);
  const [linkState, setLinkState] = useState<"idle" | "copied" | "shared">(
    "idle",
  );
  /** Two-step confirm, so a ban is never one stray click. */
  const [banTarget, setBanTarget] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");

  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    if (!canManage) return;
    try {
      const [nextMembers, nextInvites, nextBans] = await Promise.all([
        clientApi.listBoardMembers(boardId),
        clientApi.listBoardInvites(boardId),
        clientApi.listBoardBans(boardId),
      ]);
      setMembers(nextMembers);
      setInvites(nextInvites);
      setBans(nextBans);
    } catch {
      setMembers([]);
      setInvites([]);
      setBans([]);
      setError("Could not load the members.");
    }
  }, [boardId, canManage]);

  useEffect(() => {
    if (!open) return;

    inputRef.current?.focus();

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // A confirm in flight swallows the first Escape.
        if (banTarget) setBanTarget(null);
        else setOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, banTarget]);

  useEffect(() => {
    if (renaming) nameRef.current?.select();
  }, [renaming]);

  useEffect(() => {
    if (linkState === "idle") return;
    const timer = window.setTimeout(() => setLinkState("idle"), 1600);
    return () => window.clearTimeout(timer);
  }, [linkState]);

  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const address = email.trim();
    if (address.length === 0 || pending) return;

    setPending(true);
    setError(null);

    try {
      const result = await clientApi.inviteBoardMember(boardId, address);

      if (result.status === "invited") {
        setLastInvite({
          url: result.url,
          email: result.email,
          delivered: result.delivered,
        });
      }

      setEmail("");
      await load();
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 409) {
        setError(
          "That account is blocked. Unblock them below, then invite them again.",
        );
      } else if (caught instanceof ApiError && caught.status === 403) {
        setError("Only the owner can invite people.");
      } else if (caught instanceof ApiError && caught.status === 400) {
        setError("That address is not an email, or it is already the owner.");
      } else {
        setError("That invitation did not go through.");
      }
    } finally {
      setPending(false);
    }
  }

  async function revoke(inviteId: string) {
    setError(null);
    try {
      await clientApi.revokeBoardInvite(boardId, inviteId);
      await load();
    } catch {
      setError("Could not revoke that invitation.");
    }
  }

  async function unblock(userId: string) {
    setError(null);
    try {
      await clientApi.unbanBoardUser(boardId, userId);
      await load();
    } catch {
      setError("Could not unblock them.");
    }
  }

  /** The invite token only travels by share sheet where there is one. */
  async function shareInviteLink() {
    const invite = lastInvite;
    if (!invite) return;

    const result = await shareLink({ url: invite.url });

    if (result === "manual") {
      window.prompt("Copy this invite link", invite.url);
      return;
    }
    if (result === "dismissed") return;
    setLinkState(result);
  }

  async function kick(userId: string) {
    setError(null);
    try {
      await clientApi.kickBoardUser(boardId, userId);
    } catch {
      setError("Could not remove them from this session.");
    }
  }

  async function ban(userId: string) {
    setBanTarget(null);
    setError(null);
    try {
      await clientApi.banBoardUser(boardId, userId);
      await load();
    } catch {
      setError("Could not block them.");
    }
  }

  // Agents are peers on the wire — a cursor needs a name and a colour — but they
  // are not people, so they never appear in a roster of people. Their turn has
  // its own place on screen.
  const people = peers.filter((peer) => peer.kind !== "agent");

  const onlineIds = new Set(people.map((peer) => peer.userId));
  const memberIds = new Set((members ?? []).map((member) => member.userId));
  const memberNames = new Map(
    (members ?? []).map((member) => [member.userId, member.name]),
  );

  const selfPeer = people.find((peer) => peer.userId === selfUserId) ?? null;
  const displaySelfName =
    selfPeer?.name ?? memberNames.get(selfUserId ?? "") ?? selfName;

  const guests = people.filter(
    (peer) => peer.userId !== selfUserId && !memberIds.has(peer.userId),
  );

  const onlineCount = people.length;
  const waitingCount = canManage ? requests.length : 0;

  function followButton(userId: string, name: string) {
    const online = onlineIds.has(userId);
    const isSelf = userId === selfUserId;
    const isFollowed = followingUserId === userId;

    if (isSelf) return null;

    return (
      <button
        type="button"
        disabled={!online}
        onClick={() => onFollowUser(userId)}
        title={
          online
            ? isFollowed
              ? `Stop following ${name}`
              : `Follow ${name}`
            : `${name} is not in the room`
        }
        aria-label={isFollowed ? `Stop following ${name}` : `Follow ${name}`}
        aria-pressed={isFollowed}
        className={`${TINY_BUTTON} disabled:opacity-40 disabled:hover:bg-transparent`}
      >
        {isFollowed ? "Unfollow" : "Follow"}
      </button>
    );
  }

  function adminActions(member: BoardMember) {
    if (!canManage || member.role === "owner" || member.userId === ownerId) {
      return null;
    }

    const online = onlineIds.has(member.userId);

    if (banTarget === member.userId) {
      return (
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => void ban(member.userId)}
            className={`${TINY_BUTTON} text-ink`}
          >
            Block
          </button>
          <button
            type="button"
            onClick={() => setBanTarget(null)}
            className={TINY_BUTTON}
          >
            Cancel
          </button>
        </span>
      );
    }

    return (
      <span className="flex shrink-0 items-center gap-0.5">
        {followButton(member.userId, member.name)}
        {online ? (
          <button
            type="button"
            onClick={() => void kick(member.userId)}
            title={`Disconnect ${member.name} from this session — they can rejoin`}
            className={TINY_BUTTON}
          >
            Kick
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setBanTarget(member.userId)}
          title={`Block ${member.name} from this board`}
          className={TINY_BUTTON}
        >
          Ban
        </button>
      </span>
    );
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => {
          if (open) {
            setOpen(false);
            return;
          }

          // Fetching belongs to opening, not to an effect: the list is only
          // wanted after a click, and loading it in an effect means setting
          // state on mount for a panel nobody opened.
          setError(null);
          setBanTarget(null);
          setOpen(true);
          void load();
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Who is on this board"
        className="inline-flex h-7 items-center gap-1.5 rounded-control border border-line px-2.5 text-xs font-medium transition-colors hover:bg-surface-active"
      >
        <PeopleGlyph />
        <span className="hidden sm:inline">Members</span>
        <span className="font-mono text-[11px] tabular-nums text-muted">
          {onlineCount}
        </span>
        {waitingCount > 0 ? (
          <span
            title={`${waitingCount} waiting to join`}
            aria-label={`${waitingCount} waiting to join`}
            className="rounded-[3px] bg-ink px-1 py-0.5 font-mono text-[10px] leading-none tabular-nums text-surface"
          >
            +{waitingCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Board members"
          className="absolute top-9 right-0 z-30 max-h-[calc(100dvh-4rem)] w-[320px] overflow-y-auto rounded-panel border border-line bg-surface p-3 shadow-floating max-md:fixed max-md:top-[3.25rem] max-md:right-3 max-md:w-[min(320px,calc(100vw-1.5rem))] max-md:max-h-[calc(100dvh-4.5rem)]"
        >
          <div className="flex items-baseline justify-between">
            <p className="text-[11px] font-medium tracking-[0.08em] text-muted uppercase">
              {canManage ? "Members" : "In this room"}
            </p>
            <span className="font-mono text-[10px] tabular-nums text-muted">
              {onlineCount} online
            </span>
          </div>

          <p className="mt-1 text-[11px] leading-relaxed text-secondary">
            {canManage
              ? "Only these accounts can open this board. The owner always has access."
              : "Everyone drawing on this board right now."}
          </p>

          {waitingCount > 0 ? (
            <>
              <p className="mt-3 flex items-center gap-1.5 text-[10px] font-medium tracking-[0.08em] text-muted uppercase">
                Waiting to join
                <span className="font-mono tabular-nums">
                  {waitingCount}
                </span>
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {requests.map((request) => (
                  <li
                    key={request.socketId}
                    className="flex items-start gap-2 rounded-control border border-line-strong bg-surface-subtle px-2 py-1.5"
                  >
                    <Avatar id={request.userId} name={request.name} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium">
                          {request.name}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                          guest
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-[1px] bg-muted"
                        />
                        <span className="truncate font-mono text-[10px] text-muted">
                          no account · asking to open the board
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDenyGuest(request.socketId)}
                        title={`Do not let ${request.name} in`}
                        className={TINY_BUTTON}
                      >
                        Deny
                      </button>
                      <button
                        type="button"
                        onClick={() => onApproveGuest(request.socketId)}
                        title={`Let ${request.name} in`}
                        className="h-6 shrink-0 rounded-control bg-ink px-2 text-[10px] font-medium leading-none text-surface transition-opacity hover:opacity-90"
                      >
                        Let in
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          <ul className="mt-3 max-h-60 space-y-1.5 overflow-y-auto">
            {canManage ? (
              members === null ? (
                <li className="font-mono text-[11px] text-muted">Loading…</li>
              ) : (
                members.map((member) => {
                  const online = onlineIds.has(member.userId);
                  const isSelf = member.userId === selfUserId;

                  return (
                    <li
                      key={member.userId}
                      className="flex items-start gap-2 rounded-control border border-line bg-surface-subtle px-2 py-1.5"
                    >
                      <Avatar id={member.userId} name={member.name} />

                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[12px] font-medium">
                            {member.name}
                          </span>
                          {member.role === "owner" ? (
                            <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                              owner
                            </span>
                          ) : null}
                          {isSelf ? (
                            <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                              you
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={`size-1.5 shrink-0 rounded-[1px] ${
                              online ? "bg-ink" : "bg-muted"
                            }`}
                          />
                          <span className="truncate font-mono text-[10px] text-muted">
                            {online ? "online" : "offline"} · {member.email}
                          </span>
                        </span>
                      </span>

                      <span className="flex shrink-0 flex-col items-end gap-0.5">
                        {isSelf && isGuest ? (
                          renaming ? (
                            <form
                              onSubmit={(event) => {
                                event.preventDefault();
                                onRenameSelf(draftName);
                                setRenaming(false);
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                ref={nameRef}
                                value={draftName}
                                onChange={(event) =>
                                  setDraftName(event.target.value)
                                }
                                maxLength={48}
                                aria-label="Your display name"
                                className="h-6 w-24 rounded-control border border-line bg-surface px-1.5 text-[11px] outline-none focus-visible:border-line-strong"
                              />
                              <button type="submit" className={TINY_BUTTON}>
                                Save
                              </button>
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setDraftName(displaySelfName);
                                setRenaming(true);
                              }}
                              className={TINY_BUTTON}
                            >
                              Rename
                            </button>
                          )
                        ) : null}
                        {adminActions(member)}
                      </span>
                    </li>
                  );
                })
              )
            ) : (
              people.map((peer) => {
                const isSelf = peer.userId === selfUserId;

                return (
                  <li
                    key={peer.userId}
                    className="flex items-start gap-2 rounded-control border border-line bg-surface-subtle px-2 py-1.5"
                  >
                    <Avatar id={peer.userId} name={peer.name} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium">
                          {peer.name}
                        </span>
                        {isSelf ? (
                          <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                            you
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-[1px] bg-ink"
                        />
                        <span className="truncate font-mono text-[10px] text-muted">
                          in the room
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                      {isSelf && isGuest ? (
                        renaming ? (
                          <form
                            onSubmit={(event) => {
                              event.preventDefault();
                              onRenameSelf(draftName);
                              setRenaming(false);
                            }}
                            className="flex items-center gap-1"
                          >
                            <input
                              ref={nameRef}
                              value={draftName}
                              onChange={(event) =>
                                setDraftName(event.target.value)
                              }
                              maxLength={48}
                              aria-label="Your display name"
                              className="h-6 w-24 rounded-control border border-line bg-surface px-1.5 text-[11px] outline-none focus-visible:border-line-strong"
                            />
                            <button type="submit" className={TINY_BUTTON}>
                              Save
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setDraftName(displaySelfName);
                              setRenaming(true);
                            }}
                            className={TINY_BUTTON}
                          >
                            Rename
                          </button>
                        )
                      ) : null}
                      {followButton(peer.userId, peer.name)}
                    </span>
                  </li>
                );
              })
            )}
          </ul>

          {canManage && guests.length > 0 ? (
            <>
              <p className="mt-3 text-[10px] font-medium tracking-[0.08em] text-muted uppercase">
                Guests in the room
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {guests.map((guest) => (
                  <li
                    key={guest.userId}
                    className="flex items-start gap-2 rounded-control border border-line bg-surface-subtle px-2 py-1.5"
                  >
                    <Avatar id={guest.userId} name={guest.name} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12px] font-medium">
                          {guest.name}
                        </span>
                        <span className="shrink-0 font-mono text-[9px] tracking-[0.06em] text-muted uppercase">
                          guest
                        </span>
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        <span
                          aria-hidden="true"
                          className="size-1.5 shrink-0 rounded-[1px] bg-ink"
                        />
                        <span className="truncate font-mono text-[10px] text-muted">
                          no account · can be kicked
                        </span>
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-0.5">
                      {followButton(guest.userId, guest.name)}
                      <button
                        type="button"
                        onClick={() => void kick(guest.userId)}
                        title={`Disconnect ${guest.name} from this session`}
                        className={TINY_BUTTON}
                      >
                        Kick
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {canManage && invites && invites.length > 0 ? (
            <>
              <p className="mt-3 text-[10px] font-medium tracking-[0.08em] text-muted uppercase">
                Invited, not accepted
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {invites.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex items-center gap-2 rounded-control border border-line border-dashed bg-surface px-2 py-1.5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono text-[11px] text-secondary">
                        {invite.email}
                      </span>
                      <span className="block font-mono text-[10px] text-muted">
                        link expires {new Date(invite.expiresAt).toLocaleDateString()}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void revoke(invite.id)}
                      title={`Revoke the invitation for ${invite.email}`}
                      className={TINY_BUTTON}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {canManage && bans && bans.length > 0 ? (
            <>
              <p className="mt-3 text-[10px] font-medium tracking-[0.08em] text-muted uppercase">
                Blocked
              </p>
              <ul className="mt-1.5 space-y-1.5">
                {bans.map((entry) => (
                  <li
                    key={entry.userId}
                    className="flex items-center gap-2 rounded-control border border-line bg-surface-subtle px-2 py-1.5"
                  >
                    <Avatar id={entry.userId} name={entry.name} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-medium">
                        {entry.name}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-muted">
                        {entry.email}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void unblock(entry.userId)}
                      title={`Unblock ${entry.name}`}
                      className={TINY_BUTTON}
                    >
                      Unblock
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}

          {canManage && lastInvite ? (
            <div className="mt-3 rounded-control border border-line bg-surface-subtle p-2">
              <p className="text-[10px] leading-relaxed text-secondary">
                {lastInvite.delivered
                  ? `Invitation sent to ${lastInvite.email}.`
                  : "Email is not configured, so send this link yourself."}
              </p>
              <div className="mt-1.5 flex items-center gap-1.5">
                <input
                  readOnly
                  value={lastInvite.url}
                  aria-label="Invite link"
                  onFocus={(event) => event.currentTarget.select()}
                  className="h-6 min-w-0 flex-1 rounded-control border border-line bg-surface px-1.5 font-mono text-[10px] text-secondary outline-none"
                />
                <button
                  type="button"
                  onClick={() => void shareInviteLink()}
                  title="Send this invite — opens your share sheet, or copies the link"
                  className="h-6 shrink-0 rounded-control border border-line px-1.5 text-[10px] font-medium transition-colors hover:bg-surface-active"
                >
                  {linkState === "idle"
                    ? "Share"
                    : linkState === "copied"
                      ? "Copied"
                      : "Shared"}
                </button>
              </div>
            </div>
          ) : null}

          {canManage ? (
            <form onSubmit={invite} className="mt-3 flex gap-1.5">
              <label htmlFor="invite-email" className="sr-only">
                Email of the person to invite
              </label>
              <input
                id="invite-email"
                ref={inputRef}
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="teammate@studio.com"
                autoComplete="off"
                spellCheck={false}
                className="h-7 min-w-0 flex-1 rounded-control border border-line bg-surface-subtle px-2 text-xs outline-none focus-visible:border-line-strong"
              />
              <button
                type="submit"
                disabled={pending || email.trim().length === 0}
                className="h-7 shrink-0 rounded-control bg-ink px-2.5 text-xs font-medium text-surface transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {pending ? "Adding…" : "Add"}
              </button>
            </form>
          ) : null}

          {error ? (
            <p
              role="status"
              className="mt-2 text-[11px] leading-relaxed text-secondary"
            >
              {error}
            </p>
          ) : canManage ? (
            <p className="mt-2 text-[10px] leading-relaxed text-muted">
              An existing account joins immediately. Any other address gets an
              invitation link by email.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
