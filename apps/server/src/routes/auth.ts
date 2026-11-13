import { Elysia, t } from "elysia";
import type { MeResponse } from "@qqdraw/shared";
import {
  SESSION_COOKIE,
  DevSignInRefusedError,
  EmailInUseError,
  UnverifiedEmailError,
  clearCookieHeader,
  clearSessionCookie,
  createSession,
  findOrCreateDevUser,
  findOrCreateGoogleUser,
  readCookie,
  revokeSession,
  serializeCookie,
  sessionUser,
  setSessionCookie,
} from "../auth/session.ts";
import {
  OAUTH_COOKIE,
  OAUTH_TTL_SECONDS,
  createPkce,
  authorizeUrl,
  exchangeCode,
  fetchProfile,
  redirectUri,
  sameSecret,
  verifyGoogleIdToken,
} from "../auth/google.ts";
import { env } from "../env.ts";
import { aiCapabilityFor } from "../platform/settings.ts";

/**
 * Sign-in, sign-out, and "who am I".
 *
 * Two providers, one session. The dev form exists so the product can be used and
 * tested before an OAuth client exists; it is refused in production whatever the
 * env file says, and it reports itself in `methods` so no surface renders a door
 * that cannot open. Google fills `users.google_sub` and then calls
 * `createSession` exactly like the dev route does — the provider stays at the
 * edge, and everything downstream is provider-agnostic.
 */

/** A redirect that carries its own `Set-Cookie` headers, without a serializer. */
function redirectTo(location: string, cookies: string[] = []): Response {
  const headers = new Headers({ location });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  // `no-store`: a callback response must never be replayed from a cache.
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 302, headers });
}

const sessionCookie = (token: string, maxAge: number): string =>
  serializeCookie(SESSION_COOKIE, token, { maxAge });

/**
 * Where to land after signing in, restricted to this origin.
 *
 * Only a relative path is accepted: an absolute URL, a protocol-relative `//`
 * or anything else would turn the sign-in route into an open redirect. The
 * default is the gallery, which is where sign-in led before invitations existed.
 */
function safeNext(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "/boards";
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/boards";
  if (raw.length > 512) return "/boards";
  return raw;
}

export const authRoutes = new Elysia({ prefix: "/api", tags: ["auth"] })
  .get(
    "/auth/me",
    async ({ request }): Promise<MeResponse> => {
      const user = await sessionUser(request);
      // The board's agent dock and the WS handler must answer the same question;
      // both read the platform switch and the allow-list through this function.
      const ai = await aiCapabilityFor(user?.id ?? null);
      // The surfaces render whichever buttons this reports, so a provider that
      // is not configured is invisible rather than a 404 behind a real-looking
      // form.
      return {
        user,
        methods: {
          dev: env.authDevEnabled,
          google: env.googleEnabled,
          googleClientId: env.googleEnabled ? env.googleClientId : null,
        },
        ai,
      };
    },
    {
      detail: { summary: "Current account, and the available sign-in methods" },
    },
  )

  .get(
    "/auth/google",
    ({ request, status }) => {
      // Not 403: without credentials this route should not appear to exist.
      if (!env.googleEnabled) return status(404, { error: "Not found" });

      const pkce = createPkce();
      const callback = redirectUri(request);

      // The verifier and the state ride in one short-lived cookie. It is
      // HttpOnly and same-site, so a script cannot read it and another origin
      // cannot cause it to be sent. The return path rides along, encoded, so a
      // visitor who came from an invitation link lands back on it.
      const next = safeNext(new URL(request.url).searchParams.get("next"));
      const pending = serializeCookie(
        OAUTH_COOKIE,
        `${pkce.state}.${pkce.verifier}.${Buffer.from(next).toString("base64url")}`,
        { maxAge: OAUTH_TTL_SECONDS },
      );

      return redirectTo(
        authorizeUrl({
          challenge: pkce.challenge,
          state: pkce.state,
          redirectUri: callback,
        }),
        [pending],
      );
    },
    {
      detail: { summary: "Start Google sign-in (Authorization Code + PKCE)" },
    },
  )

  .get(
    "/auth/google/callback",
    async ({ request, status }) => {
      if (!env.googleEnabled) return status(404, { error: "Not found" });

      const url = new URL(request.url);

      /** Back to the gallery with a reason, and never with a live OAuth cookie. */
      const fail = (reason: string) =>
        redirectTo(`${env.webUrl}/boards?auth=${reason}`, [
          clearCookieHeader(OAUTH_COOKIE),
        ]);

      if (url.searchParams.get("error")) return fail("denied");

      const returnedState = url.searchParams.get("state") ?? "";
      const stored = readCookie(request, OAUTH_COOKIE) ?? "";
      // base64url has no dots, so the parts cannot run into one another.
      const [expectedState = "", verifier = "", encodedNext = ""] =
        stored.split(".");
      const next = safeNext(
        encodedNext === ""
          ? null
          : Buffer.from(encodedNext, "base64url").toString(),
      );

      if (
        expectedState === "" ||
        verifier === "" ||
        returnedState === "" ||
        !sameSecret(expectedState, returnedState)
      ) {
        return fail("state");
      }

      const code = url.searchParams.get("code") ?? "";
      if (code === "") return fail("code");

      try {
        const accessToken = await exchangeCode({
          code,
          verifier,
          redirectUri: redirectUri(request),
        });

        const profile = await fetchProfile(accessToken);
        if (!profile) return fail("profile");

        const user = await findOrCreateGoogleUser(profile);
        const session = await createSession(
          user.id,
          request.headers.get("user-agent"),
        );

        return redirectTo(`${env.webUrl}${next}`, [
          sessionCookie(session.token, session.maxAge),
          clearCookieHeader(OAUTH_COOKIE),
        ]);
      } catch (error) {
        if (error instanceof UnverifiedEmailError) return fail("unverified");
        if (error instanceof EmailInUseError) return fail("email-in-use");
        return fail("google");
      }
    },
    {
      detail: { summary: "Google's redirect target: exchange the code, sign in" },
    },
  )

  .post(
    "/auth/google/one-tap",
    async ({ request, body, cookie, status }) => {
      // Same rule as the redirect flow: without credentials the surface does not
      // exist, so there is no half-configured One Tap to call.
      if (!env.googleEnabled) return status(404, { error: "Not found" });

      try {
        // The credential is a signed ID token. It is verified against Google's
        // keys before a single claim is trusted.
        const profile = await verifyGoogleIdToken(body.credential);
        const user = await findOrCreateGoogleUser(profile);
        const session = await createSession(
          user.id,
          request.headers.get("user-agent"),
        );
        setSessionCookie(cookie, session.token, session.maxAge);

        return { user };
      } catch (error) {
        if (error instanceof UnverifiedEmailError) {
          return status(403, {
            error: "That Google account has no verified email address",
          });
        }
        if (error instanceof EmailInUseError) {
          return status(409, {
            error: "That email already belongs to a different Google account",
          });
        }
        return status(401, { error: "Google sign-in could not be verified" });
      }
    },
    {
      body: t.Object({
        credential: t.String({ minLength: 20, maxLength: 8192 }),
      }),
      detail: { summary: "Sign in with a Google One Tap ID token" },
    },
  )

  .post(
    "/auth/dev",
    async ({ request, body, cookie, status }) => {
      // Not 403: outside development this route should not exist at all.
      if (!env.authDevEnabled) {
        return status(404, { error: "Not found" });
      }

      const email = body?.email?.trim() || "dev@qqdraw.local";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return status(400, { error: "Enter an email address" });
      }

      // An optional allowlist narrows the door to the addresses a developer
      // named. Empty means the historical behaviour: any address.
      if (
        env.authDevEmails.length > 0 &&
        !env.authDevEmails.includes(email.toLowerCase())
      ) {
        return status(403, {
          error: "That address is not on this server's development allow-list",
        });
      }

      try {
        const user = await findOrCreateDevUser(email, body?.name ?? "");
        const session = await createSession(
          user.id,
          request.headers.get("user-agent"),
        );
        setSessionCookie(cookie, session.token, session.maxAge);

        return { user };
      } catch (error) {
        // The address belongs to an account that signed in with Google. Dev
        // sign-in proves nothing, so it may not open that row.
        if (error instanceof DevSignInRefusedError) {
          return status(403, {
            error:
              "That account signs in with Google. Use Google sign-in instead.",
          });
        }
        throw error;
      }
    },
    {
      body: t.Optional(
        t.Object({
          email: t.Optional(t.String({ maxLength: 254 })),
          name: t.Optional(t.String({ maxLength: 48 })),
        }),
      ),
      detail: { summary: "Development sign-in (disabled in production)" },
    },
  )

  .post(
    "/auth/sign-out",
    async ({ request, cookie }) => {
      const token = readCookie(request, SESSION_COOKIE);
      if (token) await revokeSession(token);
      clearSessionCookie(cookie);
      return { ok: true };
    },
    { detail: { summary: "Revoke this session" } },
  );
