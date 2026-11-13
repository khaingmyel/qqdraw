/**
 * The account contract between the API and the web app.
 *
 * Deliberately smaller than the `users` row: the browser never needs the
 * provider subject, session ids or timestamps. `plan` is here from the start so
 * the seam exists before billing does — today it is always `"free"`.
 */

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
 * button(s) it is told about, so adding Google in Phase 1 is a server change
 * with no matching `NEXT_PUBLIC_*` flag to keep in sync.
 */
export type AuthMethods = {
  dev: boolean;
};

export type MeResponse = {
  user: AccountUser | null;
  methods: AuthMethods;
};
