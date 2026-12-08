export * from "./scene";
export * from "./protocol";
export * from "./platform";
export * from "./auth";
export * from "./admin";
export * from "./labels";
export * from "./agent";
export * from "./scaffold-catalog";
export * from "./sticky";
export * from "./outline";
export * from "./artifact";
export * from "./geometry";
export * from "./plot";
export * from "./expression";
export * from "./graph";

import type { PeerKind } from "./protocol";

/**
 * Stable hash so the same user always gets the same colour across clients.
 *
 * Defined in `hash.ts` because the note builder needs it too, and a copy per
 * module is how two copies drift.
 */
export { hashString } from "./hash";
import { hashString } from "./hash";

const PRESENCE_COLORS = [
  { background: "#f6c6b8", stroke: "#b4462a" },
  { background: "#f3dcaf", stroke: "#8a6417" },
  { background: "#dce7b4", stroke: "#5f7327" },
  { background: "#bee4ce", stroke: "#2c6e4f" },
  { background: "#b7e1e4", stroke: "#1b6673" },
  { background: "#c3d6f5", stroke: "#35559c" },
  { background: "#d6ccf3", stroke: "#5b3e9e" },
  { background: "#f2c6d8", stroke: "#9c3963" },
] as const;

export type PresenceColor = {
  /** Cursor fill, remote selection outline and name chip. */
  background: string;
  /** Avatar initials and peaks of contrast. Darker than `background`. */
  stroke: string;
};

/**
 * One identity colour per user, shared by the avatar chips and the canvas
 * cursors. Values are muted pastels: the canvas needs a light fill so the
 * cursor name label (rendered in charcoal by Excalidraw) stays readable, and
 * the chrome needs a dark-enough stroke for initials.
 */
export function presenceColorForId(id: string): PresenceColor {
  return PRESENCE_COLORS[hashString(id) % PRESENCE_COLORS.length]!;
}

/**
 * The one colour an agent may wear.
 *
 * Collaborator hues are content: they mean a person. An agent that took one
 * would make "four people are here" false, and would collide with whichever
 * person already holds it. So agents are achromatic — unmistakably not a person
 * — and are told apart from each other by the role label on the cursor, not by
 * colour. Same shape as the person palette (a light fill for the charcoal name
 * label, a darker partner for text), which is what keeps it readable on any
 * canvas and in Carbon Dark under the existing inversion.
 */
export const AGENT_CURSOR_COLOR: PresenceColor = {
  background: "#e7e7e4",
  stroke: "#2b2b2b",
};

/**
 * One entry point for "what colour is this cursor", so no call site has to
 * remember the agent rule. A peer that does not say what it is reads as a
 * person, which is also what an older build's peer does.
 */
export function colorForPeer(peer: {
  userId: string;
  kind?: PeerKind;
}): PresenceColor {
  return peer.kind === "agent"
    ? AGENT_CURSOR_COLOR
    : presenceColorForId(peer.userId);
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
