/**
 * The account contract between the API and the web app.
 *
 * Deliberately smaller than the `users` row: the browser never needs the
 * provider subject, session ids or timestamps. `plan` is here from the start so
 * the seam exists before billing does — today it is always `"free"`.
 */

import type { AiCapability } from "./platform";

export type AccountUser = {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  /** Today only `"free"`. Phase 3 adds real plans behind the same field. */
  plan: string;
};

/**
 * Which sign-in methods the server currently offers. The gallery renders the
 * button(s) it is told about, so adding Google is a server change with no
 * matching `NEXT_PUBLIC_*` flag to keep in sync — and a server without Google
 * credentials renders no Google button at all, rather than one that 404s.
 */
export type AuthMethods = {
  dev: boolean;
  google: boolean;
  /**
   * The public OAuth client id, for Google Identity Services (One Tap). The
   * client id is not a secret; `null` means Google sign-in is off entirely.
   */
  googleClientId: string | null;
};

export type MeResponse = {
  user: AccountUser | null;
  methods: AuthMethods;
  /**
   * Whether the agent is on for this caller. The board renders the dock from
   * this, and the WS handler re-checks it when a turn is asked for.
   */
  ai: AiCapability;
};
