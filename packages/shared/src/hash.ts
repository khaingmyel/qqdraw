/**
 * Stable hash so the same input always gets the same result across clients.
 *
 * FNV-1a: small, dependency-free, and stable across versions — which is what
 * matters when the result ends up in an element id, a seed or a colour, all of
 * which two tabs have to agree on without talking to each other.
 */
export function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}
