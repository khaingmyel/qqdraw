"use client";

import type {
  AgentTurn,
  FollowAction,
  JoinRequest,
  Peer,
  PresenceState,
  SceneElement,
  SceneFile,
  ServerMessage,
  ViewportBounds,
} from "@qqdraw/shared";
import { useEffect, useRef, useState } from "react";
import type { Identity } from "../identity";
import {
  CollabConnection,
  type CollabStatus,
  type WelcomeMessage,
} from "./connection";

const WS_URL = process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:3001/ws";

export type CollabSceneHandlers = {
  onWelcome: (message: WelcomeMessage) => void;
  onElements: (elements: SceneElement[], from: string, agent?: boolean) => void;
  onFiles: (files: SceneFile[], from: string) => void;
  onPresence: (message: {
    socketId: string;
    userId: string;
    pointer: PresenceState["pointer"];
    button: PresenceState["button"];
    selectedElementIds: string[];
  }) => void;
  onPeerLeft: (socketId: string) => void;
  /** The owner renamed the board; the header follows it live. */
  onBoardTitle?: (title: string) => void;
  onFollow: (message: Extract<ServerMessage, { t: "follow" }>) => void;
  onViewport: (message: Extract<ServerMessage, { t: "viewport" }>) => void;
};

/**
 * Keeps the socket alive for the lifetime of the board screen and exposes the
 * two things the canvas needs: a way to push local changes out, and peer state
 * for the chrome.
 */
export function useCollab(options: {
  boardId: string;
  identity: Identity | null;
  handlers: CollabSceneHandlers;
}) {
  const { boardId, identity, handlers } = options;

  const [status, setStatus] = useState<CollabStatus>("connecting");
  const [peers, setPeers] = useState<Peer[]>([]);
  /** Who the server says this connection is — the account id when signed in. */
  const [selfUserId, setSelfUserId] = useState<string | null>(null);
  /**
   * Whether that connection is anonymous.
   *
   * Told by the server rather than inferred: a guest's id is the server's own
   * (`guest:<socket>`), so it no longer equals the id the browser asked for.
   * `null` until a welcome says.
   */
  const [selfGuest, setSelfGuest] = useState<boolean | null>(null);
  /**
   * The turn the room is running, or the last one it finished.
   *
   * State rather than an imperative handle: a late joiner receives it in
   * `welcome`, and everyone else receives a whole snapshot whenever it changes,
   * so there is one code path for both.
   */
  const [agentTurn, setAgentTurn] = useState<AgentTurn | null>(null);
  /** A refusal worth showing: "still drawing", "sign in", "too long". */
  const [notice, setNotice] = useState<{ code: string; message: string } | null>(
    null,
  );
  /** The close code behind a fatal stop, so the chrome can explain it. */
  const [closedCode, setClosedCode] = useState<number | null>(null);
  /**
   * Set while the server is holding this guest at the door.
   *
   * Not a status: the socket is open and healthy, the board just has not let
   * them in. It carries the name the request was made with, which is what the
   * waiting screen shows.
   */
  const [pending, setPending] = useState<
    Extract<ServerMessage, { t: "join-pending" }> | null
  >(null);
  /** Guests knocking on this board. Only the owner is ever sent these. */
  const [requests, setRequests] = useState<JoinRequest[]>([]);

  const connectionRef = useRef<CollabConnection | null>(null);
  const handlersRef = useRef(handlers);

  /** socketId → userId, so a departing socket only drops a person when it was
   * their last connection. */
  const socketsRef = useRef(new Map<string, string>());

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const userId = identity?.userId;
  const userName = identity?.name;

  useEffect(() => {
    if (!identity) return;

    const connection = new CollabConnection({
      url: WS_URL,
      boardId,
      identity,
      handlers: {
        onStatus: setStatus,
        onWelcome: (message) => {
          socketsRef.current = new Map(
            Object.values(message.presence).map((entry) => [
              entry.socketId,
              entry.userId,
            ]),
          );
          socketsRef.current.set(message.self.socketId, message.self.userId);
          setPeers(message.peers);
          setSelfUserId(message.self.userId);
          setSelfGuest(message.self.guest === true);
          setAgentTurn(message.agent ?? null);
          setClosedCode(null);
          setPending(null);
          setRequests(message.requests ?? []);
          handlersRef.current.onWelcome(message);
        },
        onElements: (elements, from, agent) =>
          handlersRef.current.onElements(elements, from, agent),
        onFiles: (files, from) => handlersRef.current.onFiles(files, from),
        onPresence: (message) => {
          handlersRef.current.onPresence({
            socketId: message.socketId,
            userId: message.userId,
            pointer: message.pointer,
            button: message.button,
            selectedElementIds: message.selectedElementIds,
          });
        },
        onPeerJoined: (peer, socketId) => {
          socketsRef.current.set(socketId, peer.userId);
          setPeers((current) => [
            ...current.filter((entry) => entry.userId !== peer.userId),
            peer,
          ]);
        },
        onPeerLeft: (leftUserId, socketId) => {
          socketsRef.current.delete(socketId);
          const stillHere = [...socketsRef.current.values()].includes(leftUserId);
          if (!stillHere) {
            setPeers((current) =>
              current.filter((entry) => entry.userId !== leftUserId),
            );
          }
          handlersRef.current.onPeerLeft(socketId);
        },
        onBoardTitle: (title) => handlersRef.current.onBoardTitle?.(title),
        onFollow: (message) => handlersRef.current.onFollow(message),
        onViewport: (message) => handlersRef.current.onViewport(message),
        onAgent: (turn) => setAgentTurn(turn),
        onError: (message) => setNotice(message),
        onClosed: (code) => {
          setClosedCode(code);
          // A stopped socket is no longer at the door: the waiting panel would
          // otherwise outlive the connection that made the request.
          setPending(null);
          // ...and it is no longer in the room either. A kicked tab that kept its
          // roster would show people it can no longer see or be seen by; the next
          // welcome is what fills it again.
          setPeers([]);
          setSelfGuest(null);
          socketsRef.current.clear();
        },
        onJoinPending: (message) => {
          // At the door is still anonymous, and that is what the chrome renders.
          setSelfGuest(true);
          setPending(message);
        },
        onJoinRequest: (request) =>
          setRequests((current) => [
            ...current.filter((entry) => entry.socketId !== request.socketId),
            request,
          ]),
        onJoinRequestGone: (socketId) =>
          setRequests((current) =>
            current.filter((entry) => entry.socketId !== socketId),
          ),
      },
    });

    connectionRef.current = connection;
    connection.connect();

    return () => {
      connection.disconnect();
      connectionRef.current = null;
    };
    // `identity` is recreated on rename, which is exactly when we want to
    // re-handshake so peers see the new name.
  }, [boardId, userId, userName]); // eslint-disable-line react-hooks/exhaustive-deps

  return {
    status,
    peers,
    selfUserId,
    selfGuest,
    closedCode,
    agentTurn,
    notice,
    pending,
    requests,
    dismissNotice: () => setNotice(null),
    /**
     * The connection id behind a person, for actions that are per connection
     * (following a cursor). `null` when they have no live socket.
     */
    socketIdFor: (userId: string): string | null => {
      for (const [socketId, id] of socketsRef.current) {
        if (id === userId) return socketId;
      }
      return null;
    },
    sendElements: (elements: readonly SceneElement[]) =>
      connectionRef.current?.sendElements(elements),
    sendFiles: (files: readonly SceneFile[]) =>
      connectionRef.current?.sendFiles(files),
    sendPresence: (presence: PresenceState) =>
      connectionRef.current?.sendPresence(presence),
    sendFollow: (target: string, action: FollowAction) =>
      connectionRef.current?.sendFollow(target, action),
    sendViewport: (bounds: ViewportBounds) =>
      connectionRef.current?.sendViewport(bounds),
    sendAsk: (prompt: string, viewport?: ViewportBounds) =>
      connectionRef.current?.sendAsk(prompt, viewport),
    sendRevert: (requestId: string) =>
      connectionRef.current?.sendRevert(requestId),
    approveGuest: (socketId: string) =>
      connectionRef.current?.approveGuest(socketId),
    denyGuest: (socketId: string) =>
      connectionRef.current?.denyGuest(socketId),
  };
}
