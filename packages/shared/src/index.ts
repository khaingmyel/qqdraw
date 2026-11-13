export * from "./scene";
export * from "./protocol";
export * from "./auth";
export * from "./labels";

/**
 * Stable hash so the same user always gets the same colour across clients.
 */
export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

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

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
