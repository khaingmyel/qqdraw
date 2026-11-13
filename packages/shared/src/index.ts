export * from "./scene";
export * from "./protocol";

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
  "#e0533d",
  "#2f6f4f",
  "#3b5bdb",
  "#a855f7",
  "#0e7490",
  "#b45309",
  "#be185d",
  "#4d7c0f",
] as const;

export function colorForId(id: string): string {
  return PRESENCE_COLORS[hashString(id) % PRESENCE_COLORS.length];
}

export function initialsFor(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[1]![0]!).toUpperCase();
}
