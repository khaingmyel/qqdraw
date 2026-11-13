import {
  createHash,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify,
} from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";
import { env } from "../env.ts";

/**
 * Google sign-in, Authorization Code with PKCE.
 *
 * The browser never sees the client secret and never holds a token: it is sent
 * to Google, comes back to this server with a code, and the code is exchanged
 * here. PKCE is what makes that safe even though the code travels through the
 * browser — a stolen code is useless without the verifier, which never leaves a
 * cookie scoped to this origin.
 *
 * `state` is the other half: it ties the callback to the request that started
 * it, so a code cannot be pushed at a signed-in user's browser by someone else.
 */

export const OAUTH_COOKIE = "qqdraw_oauth";

/** How long someone may sit on Google's consent screen before we give up. */
export const OAUTH_TTL_SECONDS = 600;

const AUTHORIZE_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT = "https://openidconnect.googleapis.com/v1/userinfo";

const SCOPE = "openid email profile";

export type GoogleProfile = {
  /** Google's subject id: stable forever, never reused. Key accounts on this. */
  sub: string;
  email: string;
  /** Only a verified email may claim an existing account. */
  emailVerified: boolean;
  name: string;
  avatarUrl: string | null;
};

export type Pkce = {
  verifier: string;
  challenge: string;
  state: string;
};

export function createPkce(): Pkce {
  // 32 bytes → 43 base64url characters, the shortest verifier PKCE allows.
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const state = randomBytes(16).toString("base64url");

  return { verifier, challenge, state };
}

/**
 * The callback URL Google compares byte for byte.
 *
 * Derived from the request so it matches the host the browser actually used —
 * `localhost:3001` in development, and the web origin in production where the
 * API is proxied under `/api`. An override exists for proxies that rewrite
 * `Host`, which would otherwise make the two disagree.
 */
export function redirectUri(request: Request): string {
  if (env.googleRedirectUri) return env.googleRedirectUri;
  return new URL("/api/auth/google/callback", request.url).toString();
}

export function authorizeUrl(input: {
  challenge: string;
  state: string;
  redirectUri: string;
}): string {
  const url = new URL(AUTHORIZE_ENDPOINT);
  url.searchParams.set("client_id", env.googleClientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // Always show the picker: the common case is two Google accounts on one
  // machine, and silently reusing the last one is the wrong default.
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

/** Constant-time comparison, so a wrong `state` leaks nothing by timing. */
export function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class GoogleAuthError extends Error {}

/** Code → access token. Server-side, with the secret and the verifier. */
export async function exchangeCode(input: {
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<string> {
  const body = new URLSearchParams({
    code: input.code,
    client_id: env.googleClientId,
    client_secret: env.googleClientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
    code_verifier: input.verifier,
  });

  const response = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!response.ok) {
    throw new GoogleAuthError(`token exchange failed (${response.status})`);
  }

  const payload = (await response.json()) as { access_token?: unknown };
  if (typeof payload.access_token !== "string" || payload.access_token === "") {
    throw new GoogleAuthError("token exchange returned no access token");
  }

  return payload.access_token;
}

/**
 * The profile comes from the userinfo endpoint rather than a decoded id_token:
 * the token was just fetched from Google over TLS, so a signature check would
 * only re-prove what the transport already did.
 */
export async function fetchProfile(
  accessToken: string,
): Promise<GoogleProfile | null> {
  const response = await fetch(USERINFO_ENDPOINT, {
    headers: { authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) return null;

  const payload = (await response.json()) as {
    sub?: unknown;
    email?: unknown;
    email_verified?: unknown;
    name?: unknown;
    picture?: unknown;
  };

  if (typeof payload.sub !== "string" || payload.sub === "") return null;

  const email =
    typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";

  return {
    sub: payload.sub,
    email,
    emailVerified: payload.email_verified === true,
    name:
      (typeof payload.name === "string" && payload.name.trim()) ||
      email.split("@")[0] ||
      "Google user",
    avatarUrl: typeof payload.picture === "string" ? payload.picture : null,
  };
}

/**
 * Google One Tap delivers an ID token, not a code: there is no redirect and no
 * client secret in the browser. The token is signed by Google, so it has to be
 * checked rather than decoded — a forged one would otherwise be a free session.
 *
 * Verification is local against Google's published certificates: issuer and
 * audience are pinned, expiry is enforced, and the RS256 signature is checked
 * with the `kid`'s public key. Certificates are cached for an hour, which is well
 * inside Google's own rotation cadence; an unknown `kid` forces one refetch so a
 * rotation is not an outage.
 */

const CERTIFICATES_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
const CERTIFICATES_TTL_MS = 60 * 60 * 1000;
const GOOGLE_ISSUERS = new Set([
  "accounts.google.com",
  "https://accounts.google.com",
]);

type IdTokenHeader = { alg?: unknown; kid?: unknown };

type IdTokenClaims = {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
  exp?: unknown;
  iat?: unknown;
};

let cachedCertificates: {
  keys: Map<string, KeyObject>;
  expiresAt: number;
} | null = null;

function decodeSegment<T>(segment: string): T | null {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

async function googleCertificates(
  refresh = false,
): Promise<Map<string, KeyObject>> {
  if (!refresh && cachedCertificates && cachedCertificates.expiresAt > Date.now()) {
    return cachedCertificates.keys;
  }

  const response = await fetch(CERTIFICATES_ENDPOINT, {
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) {
    throw new GoogleAuthError(`certificates unavailable (${response.status})`);
  }

  const payload = (await response.json()) as { keys?: unknown };
  const entries = Array.isArray(payload.keys) ? payload.keys : [];
  const keys = new Map<string, KeyObject>();

  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const jwk = entry as {
      kid?: unknown;
      kty?: unknown;
      n?: unknown;
      e?: unknown;
    };
    if (
      jwk.kty !== "RSA" ||
      typeof jwk.kid !== "string" ||
      typeof jwk.n !== "string" ||
      typeof jwk.e !== "string"
    ) {
      continue;
    }

    try {
      keys.set(
        jwk.kid,
        createPublicKey({ key: entry as JsonWebKey, format: "jwk" }),
      );
    } catch {
      // A single malformed entry should not hide the rest of the set.
    }
  }

  if (keys.size === 0) throw new GoogleAuthError("no usable certificates");

  cachedCertificates = { keys, expiresAt: Date.now() + CERTIFICATES_TTL_MS };
  return keys;
}

/**
 * ID token → profile, or a `GoogleAuthError`. The claims are only trusted after
 * the signature, issuer, audience and expiry all check out.
 */
export async function verifyGoogleIdToken(
  credential: string,
): Promise<GoogleProfile> {
  const parts = credential.split(".");
  if (parts.length !== 3) throw new GoogleAuthError("malformed credential");
  const [headerPart, payloadPart, signaturePart] = parts as [
    string,
    string,
    string,
  ];

  const header = decodeSegment<IdTokenHeader>(headerPart);
  const claims = decodeSegment<IdTokenClaims>(payloadPart);
  if (!header || !claims) throw new GoogleAuthError("malformed credential");
  if (header.alg !== "RS256") throw new GoogleAuthError("unexpected algorithm");
  if (typeof header.kid !== "string" || header.kid === "") {
    throw new GoogleAuthError("missing key id");
  }

  let key = (await googleCertificates()).get(header.kid);
  // Google rotates signing keys; a token signed with a brand-new `kid` is worth
  // one refetch before it is called invalid.
  if (!key) key = (await googleCertificates(true)).get(header.kid);
  if (!key) throw new GoogleAuthError("unknown signing key");

  let signatureValid = false;
  try {
    signatureValid = verify(
      "RSA-SHA256",
      Buffer.from(`${headerPart}.${payloadPart}`),
      key,
      Buffer.from(signaturePart, "base64url"),
    );
  } catch {
    signatureValid = false;
  }
  if (!signatureValid) throw new GoogleAuthError("bad signature");

  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) {
    throw new GoogleAuthError("wrong issuer");
  }
  if (typeof claims.aud !== "string" || claims.aud !== env.googleClientId) {
    throw new GoogleAuthError("wrong audience");
  }

  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp <= now) {
    throw new GoogleAuthError("expired credential");
  }
  if (typeof claims.iat === "number" && claims.iat > now + 300) {
    throw new GoogleAuthError("credential issued in the future");
  }

  if (typeof claims.sub !== "string" || claims.sub === "") {
    throw new GoogleAuthError("missing subject");
  }
  const email =
    typeof claims.email === "string" ? claims.email.trim().toLowerCase() : "";
  if (email === "") throw new GoogleAuthError("missing email");

  return {
    sub: claims.sub,
    email,
    // Google sends a boolean here, but older tokens have carried the string.
    emailVerified:
      claims.email_verified === true || claims.email_verified === "true",
    name:
      (typeof claims.name === "string" && claims.name.trim()) ||
      email.split("@")[0] ||
      "Google user",
    avatarUrl: typeof claims.picture === "string" ? claims.picture : null,
  };
}
