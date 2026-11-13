"use client";

import { useCallback, useEffect, useState } from "react";

export type Identity = {
  userId: string;
  name: string;
};

const STORAGE_KEY = "qqdraw:identity:v1";

function createIdentity(): Identity {
  const suffix = Math.random().toString(16).slice(2, 6);
  return {
    userId: crypto.randomUUID(),
    name: `Guest ${suffix}`,
  };
}

function readStoredIdentity(): Identity | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<Identity>;
    if (typeof parsed.userId !== "string" || typeof parsed.name !== "string") {
      return null;
    }
    return { userId: parsed.userId, name: parsed.name };
  } catch {
    return null;
  }
}

/**
 * Anonymous identity: a stable id per browser plus a display name. Enough for
 * presence. Swap in real auth later without touching the collab protocol.
 */
export function useIdentity() {
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    const stored = readStoredIdentity();
    const next = stored ?? createIdentity();

    if (!stored) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }

    // localStorage is only readable after mount, so the identity necessarily
    // arrives one render late. That is the point: no hydration mismatch.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIdentity(next);
  }, []);

  const rename = useCallback((name: string) => {
    const trimmed = name.trim().slice(0, 48);
    setIdentity((current) => {
      if (!current) return current;

      const next = {
        ...current,
        name: trimmed.length > 0 ? trimmed : current.name,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  return { identity, rename };
}
