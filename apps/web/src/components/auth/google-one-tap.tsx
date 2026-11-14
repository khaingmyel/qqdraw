"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, clientApi } from "@/lib/api";

/**
 * Google One Tap.
 *
 * The prompt is Google's, drawn in its own iframe by Google Identity Services.
 * All this component owns is the plumbing: load the script once, initialise it
 * with the public client id, prompt, and hand the returned ID token to the API,
 * which verifies it against Google's signing keys before minting a session.
 *
 * One Tap is an enhancement, never the only door. If the script is blocked, the
 * browser lacks FedCM, or the visitor dismissed it, the explicit "Continue with
 * Google" button beside it still works — which is why a failure here is silent
 * rather than an error banner.
 */

type CredentialResponse = { credential?: string };

type GoogleIdentityServices = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: CredentialResponse) => void;
        auto_select?: boolean;
        cancel_on_tap_outside?: boolean;
        use_fedcm_for_prompt?: boolean;
      }) => void;
      prompt: () => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const SCRIPT_ID = "google-identity-services";
const SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const SCRIPT_TIMEOUT_MS = 10_000;

function waitForScript(script: HTMLScriptElement): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("Google Identity Services timed out")),
      SCRIPT_TIMEOUT_MS,
    );
    const loaded = () => {
      clearTimeout(timer);
      resolve();
    };
    const failed = () => {
      clearTimeout(timer);
      reject(new Error("Google Identity Services failed to load"));
    };

    script.addEventListener("load", loaded, { once: true });
    script.addEventListener("error", failed, { once: true });
  });
}

function loadGoogleScript(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();

  const existing = document.getElementById(SCRIPT_ID);
  if (existing instanceof HTMLScriptElement) return waitForScript(existing);

  const script = document.createElement("script");
  script.id = SCRIPT_ID;
  script.src = SCRIPT_SRC;
  script.async = true;
  script.defer = true;
  document.head.appendChild(script);

  return waitForScript(script);
}

export function GoogleOneTap({
  clientId,
  next,
}: {
  clientId: string;
  /** Page to land on after signing in, if the caller named one. */
  next?: string | null;
}) {
  const router = useRouter();
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function start() {
      try {
        await loadGoogleScript();
        if (!active || !window.google) return;

        window.google.accounts.id.initialize({
          client_id: clientId,
          // Never reuse the last identity silently: the common case is more than
          // one Google account on a machine, and the wrong one is worse than a
          // second click.
          auto_select: false,
          cancel_on_tap_outside: true,
          use_fedcm_for_prompt: true,
          callback: (response) => {
            const credential = response.credential;
            if (!credential) return;

            setSigningIn(true);
            setError(null);

            void (async () => {
              try {
                await clientApi.googleOneTap(credential);
                // A caller that named a page wants to be taken there; otherwise
                // the cookie is set by the API response and a refresh re-renders
                // the server components, replacing the wall with the gallery.
                if (next) window.location.assign(next);
                else router.refresh();
              } catch (cause) {
                if (!active) return;
                setError(
                  cause instanceof ApiError
                    ? cause.message
                    : "Could not sign in with Google",
                );
                setSigningIn(false);
              }
            })();
          },
        });

        window.google.accounts.id.prompt();
      } catch {
        // Blocked script, unsupported browser, offline. The ordinary Google
        // button below is the fallback, so there is nothing to report here.
      }
    }

    void start();

    return () => {
      active = false;
    };
  }, [clientId, next, router]);

  if (error) {
    return (
      <p
        role="alert"
        className="mt-3 border-t border-line pt-3 text-[11px] leading-relaxed text-secondary"
      >
        {error}
      </p>
    );
  }

  if (signingIn) {
    return (
      <p role="status" className="mt-3 text-[11px] leading-relaxed text-muted">
        Signing you in with Google…
      </p>
    );
  }

  return null;
}
