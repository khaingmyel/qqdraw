"use client";

import { useCallback, useEffect, useState } from "react";

export type Identity = {
  userId: string;
  name: string;
};

/**
 * Identity is **per browsing session**, not per browser.
 *
 * `sessionStorage` is scoped to one tab: two tabs are two people, which is what
 * presence needs in order to draw two cursors. `localStorage` only remembers the
 * name you last chose, so a new tab (or a new day) starts as you instead of
 * `Guest a1b2`.
 */
const TAB_KEY = "qqdraw:identity:v2";
const PROFILE_KEY = "qqdraw:profile:v1";
/** v1 kept the id in localStorage, so every tab shared one person. */
const LEGACY_KEY = "qqdraw:identity:v1";

const GUEST_NAME = /^Guest [0-9a-f]{4}$/;

function guestName(): string {
  return `Guest ${Math.random().toString(16).slice(2, 6)}`;
}

function createIdentity(name?: string | null): Identity {
  return {
    userId: crypto.randomUUID(),
    name: name ?? guestName(),
  };
}

function normalizeName(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const trimmed = value.trim().slice(0, 48);
  return trimmed.length > 0 ? trimmed : null;
}

function readStoredIdentity(): Identity | null {
  try {
    const raw = window.sessionStorage.getItem(TAB_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<Identity>;
    const name = normalizeName(parsed.name);
    if (typeof parsed.userId !== "string" || !parsed.userId || !name) {
      return null;
    }
    return { userId: parsed.userId, name };
  } catch {
    return null;
  }
}

/** The name this browser chose last, if it was chosen rather than generated. */
function readProfileName(): string | null {
  try {
    const raw = window.localStorage.getItem(PROFILE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { name?: unknown };
      const name = normalizeName(parsed.name);
      if (name) return name;
    }

    // Migrate v1: keep the name the user may have picked, drop the shared id.
    const legacyRaw = window.localStorage.getItem(LEGACY_KEY);
    window.localStorage.removeItem(LEGACY_KEY);
    if (!legacyRaw) return null;

    const legacy = JSON.parse(legacyRaw) as { name?: unknown };
    const legacyName = normalizeName(legacy.name);
    if (!legacyName || GUEST_NAME.test(legacyName)) return null;

    window.localStorage.setItem(
      PROFILE_KEY,
      JSON.stringify({ name: legacyName }),
    );
    return legacyName;
  } catch {
    return null;
  }
}

/**
 * Anonymous identity: one id per tab, and a name that survives reloads. Enough
 * for presence. Swap in real auth later without touching the collab protocol.
 */
export function useIdentity() {
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    const stored = readStoredIdentity();
    const next = stored ?? createIdentity(readProfileName());

    if (!stored) {
      window.sessionStorage.setItem(TAB_KEY, JSON.stringify(next));
    }

    // Storage is only readable after mount, so the identity necessarily arrives
    // one render late. That is the point: no hydration mismatch.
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
      window.sessionStorage.setItem(TAB_KEY, JSON.stringify(next));
      window.localStorage.setItem(
        PROFILE_KEY,
        JSON.stringify({ name: next.name }),
      );
      return next;
    });
  }, []);

  return { identity, rename };
}
