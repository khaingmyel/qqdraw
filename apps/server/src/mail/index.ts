import { env } from "../env.ts";

/**
 * Outbound mail, deliberately one function wide.
 *
 * There is exactly one message in the product — "you were invited to a board" —
 * and no template engine, no queue and no provider SDK. With `RESEND_API_KEY`
 * set it posts to Resend; without it, it logs the link and reports
 * `delivered: false`, which is what lets the invite flow work in development and
 * in `bun run smoke` without a mail account. The create-invite response always
 * carries the link too, so an owner can hand it over themselves.
 */
export type InviteMail = {
  to: string;
  boardTitle: string;
  inviterName: string;
  url: string;
  expiresAt: string;
};

const RESEND_ENDPOINT = "https://api.resend.com/emails";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export async function sendInviteMail(
  mail: InviteMail,
): Promise<{ delivered: boolean }> {
  const subject = `${mail.inviterName} invited you to “${mail.boardTitle}” on qqdraw`;
  const text = [
    `${mail.inviterName} invited you to the board “${mail.boardTitle}” on qqdraw.`,
    "",
    `Open it: ${mail.url}`,
    "",
    `The link works until ${new Date(mail.expiresAt).toDateString()} and only for this email address.`,
  ].join("\n");

  if (!env.mailEnabled) {
    console.log(`[mail] ${subject}\n[mail] to: ${mail.to}\n[mail] ${mail.url}`);
    return { delivered: false };
  }

  const html = [
    `<p>${escapeHtml(mail.inviterName)} invited you to the board <strong>${escapeHtml(mail.boardTitle)}</strong> on qqdraw.</p>`,
    `<p><a href="${escapeHtml(mail.url)}">Open the board</a></p>`,
    `<p>The link works until ${escapeHtml(new Date(mail.expiresAt).toDateString())} and only for this email address.</p>`,
  ].join("");

  try {
    const response = await fetch(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.resendApiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: env.mailFrom,
        to: [mail.to],
        subject,
        text,
        html,
      }),
    });

    if (!response.ok) {
      console.error(
        `[mail] provider rejected the invite for ${mail.to} (${response.status})`,
      );
      return { delivered: false };
    }

    return { delivered: true };
  } catch (error) {
    // A mail failure must not fail the invitation: the link is still returned to
    // the owner, so the board is shareable even when the provider is down.
    console.error("[mail] provider unreachable", error);
    return { delivered: false };
  }
}
