"use client";

import type {
  Peer,
  PresenceState,
  SceneElement,
  SceneFile,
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
  onElements: (elements: SceneElement[], from: string) => void;
  onFiles: (files: SceneFile[], from: string) => void;
  onPresence: (message: {
    userId: string;
    pointer: PresenceState["pointer"];
    button: PresenceState["button"];
    selectedElementIds: string[];
  }) => void;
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

  const connectionRef = useRef<CollabConnection | null>(null);
  const handlersRef = useRef(handlers);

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
          setPeers(message.peers);
          handlersRef.current.onWelcome(message);
        },
        onElements: (elements, from) =>
          handlersRef.current.onElements(elements, from),
        onFiles: (files, from) => handlersRef.current.onFiles(files, from),
        onPresence: (message) => {
          handlersRef.current.onPresence({
            userId: message.userId,
            pointer: message.pointer,
            button: message.button,
            selectedElementIds: message.selectedElementIds,
          });
        },
        onPeerJoined: (peer) => {
          setPeers((current) => [
            ...current.filter((entry) => entry.userId !== peer.userId),
            peer,
          ]);
        },
        onPeerLeft: (leftUserId) => {
          setPeers((current) =>
            current.filter((entry) => entry.userId !== leftUserId),
          );
        },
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
    sendElements: (elements: readonly SceneElement[]) =>
      connectionRef.current?.sendElements(elements),
    sendFiles: (files: readonly SceneFile[]) =>
      connectionRef.current?.sendFiles(files),
    sendPresence: (presence: PresenceState) =>
      connectionRef.current?.sendPresence(presence),
  };
}
