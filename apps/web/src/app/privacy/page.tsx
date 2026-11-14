import type { Metadata } from "next";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_EMAIL, pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy policy — qqdraw",
  description:
    "What qqdraw stores, why, who else sees it, and how to get it deleted. No analytics, no advertising, no third-party cookies.",
  path: "/privacy",
});

const CONTACT = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="14 November 2026"
      lead="qqdraw is a small shared whiteboard. This page lists what the service stores, why it stores it, who else sees it, and how to get rid of it. It describes what the running service does — if you find a gap between this page and the product, that is a bug worth reporting."
    >
      <h2>Who runs this</h2>
      <p>
        qqdraw is run by the operator of the domain you are reading it on. For
        anything on this page — a copy of your data, a deletion, a question —
        write to {CONTACT}.
      </p>

      <h2>What is stored</h2>
      <p>
        An account exists only if you signed in. Signing in with Google gives
        the service your Google account id, your email address, your display
        name and your avatar URL. Google has verified the address; nothing else
        is requested from your Google account. The service keeps:
      </p>
      <ul>
        <li>
          <strong>The account</strong> — email address, display name, avatar
          URL, when it was created and when it was last seen.
        </li>
        <li>
          <strong>The session</strong> — a hash of the sign-in token, your
          browser&rsquo;s user-agent string, and an expiry date. The token
          itself lives only in your browser&rsquo;s cookie.
        </li>
        <li>
          <strong>The board</strong> — title, whether it is public or private,
          who owns it, when it was created and last changed, and the drawing
          itself: every element, including deleted ones, because keeping the
          deletion is how two copies of a board converge.
        </li>
        <li>
          <strong>Images</strong> — the picture you paste or upload, stored as a
          file on the server, plus its type, size and checksum. Identical
          images share one stored file.
        </li>
        <li>
          <strong>Comments and chat</strong> — the text, the name attached to
          it, and for a comment the point on the board it is pinned to.
        </li>
        <li>
          <strong>Invitations</strong> — the address you invited, a hash of the
          invitation link, and an expiry date. Invitations expire after 7 days.
        </li>
        <li>
          <strong>Membership and blocks</strong> — which account belongs to
          which private board, and which accounts a board owner has blocked.
        </li>
      </ul>

      <h2>What is not stored</h2>
      <ul>
        <li>
          No IP addresses in the application&rsquo;s database. The web server
          keeps ordinary access logs, as any web server does, and the
          application does not link them to an account.
        </li>
        <li>
          No analytics, no advertising, no tracking pixels, no third-party
          cookies. The only scripts loaded from outside this site are
          Google&rsquo;s, and only on the sign-in surface.
        </li>
        <li>
          Cursors, selections and the viewport are live only: they are passed
          between the browsers in the room and never written down. Close the tab
          and they are gone.
        </li>
      </ul>

      <h2>Cookies</h2>
      <p>
        Three, all of them for signing in and staying signed in. There is no
        consent banner because there is nothing to measure, sell or opt out of.
      </p>
      <ul>
        <li>
          <code>qqdraw_session</code> — which account this browser is. HttpOnly
          (no script can read it), SameSite=Lax, Secure over HTTPS, and it
          expires after 30 days. Signing out clears it.
        </li>
        <li>
          <code>qqdraw_oauth</code> — alive only during a Google sign-in, where
          it carries the state that makes the redirect safe. Removed when the
          sign-in finishes, successfully or not.
        </li>
        <li>
          <code>qqdraw_admin_session</code> — platform administrators only. It
          is a separate identity from a board account.
        </li>
      </ul>

      <h2>Public boards are public</h2>
      <p>
        A public board is the invitation: anyone with the link can open it, read
        it, draw on it and take a copy, with or without an account. Guests are
        given a name and a colour of their choosing, and the server does not
        know who they are.
      </p>
      <p>
        A private board is narrower: only the owner and the people invited can
        open it, and everyone else is told the board does not exist. Either way,
        treat a board as shared with the people in it — they can copy what is on
        it.
      </p>

      <h2>The agent</h2>
      <p>
        The agent does nothing until you ask it something. When you do, the text
        you typed and a list of the elements already on the board — their type
        and their text, one per line — are sent to the model provider this
        deployment is configured with, OpenAI by default, so it can decide what
        to draw. If the deployment has TypeSafe configured, the text of the
        request is also sent there to classify what kind of diagram is wanted.
      </p>
      <p>
        Nothing else leaves the server: not your email address, not your account
        id, not your images. The model provider&rsquo;s own terms and retention
        apply to what it receives, and this service cannot delete the
        provider&rsquo;s copy of it.
      </p>
      <p>
        Each turn costs money, which is why there is an hourly limit. The limit,
        and whether the agent is available at all, is set by the operator.
      </p>

      <h2>Email</h2>
      <p>
        An invitation to a private board is delivered as email through Resend,
        the mail provider this deployment uses. The message contains the
        board&rsquo;s title and the invitation link — nothing else.
      </p>

      <h2>Who else can see it</h2>
      <ul>
        <li>
          <strong>The people in the room with you</strong> — what you draw, the
          name and colour you are given, your cursor, and anything you post in
          chat or comments. On a public board that includes people you have
          never met.
        </li>
        <li>
          <strong>Platform administrators</strong> — the dashboard lists
          accounts and boards by title, owner, element count and dates. It has
          no way to open a board, so board contents are not part of that view.
          As with any server, the operator controls the database itself.
        </li>
        <li>
          <strong>The model provider</strong>, and only when you use the agent,
          as described above.
        </li>
      </ul>
      <p>
        Nobody else. Nothing is sold, rented or shared for advertising, and
        there is no profile of your activity kept anywhere.
      </p>

      <h2>Keeping and deleting</h2>
      <ul>
        <li>
          A board&rsquo;s contents live until the board is deleted. Deleting it
          removes its elements, images, comments, chat and invitations, and
          collects image files that nothing else refers to.
        </li>
        <li>Sessions expire after 30 days. Invitations expire after 7.</li>
        <li>
          Deleting an account removes its sessions, its boards, its memberships
          and its blocks.
        </li>
        <li>
          There is no delete button in the product yet. Write to {CONTACT} and
          it will be done, from your address, without asking why.
        </li>
        <li>
          You can export any board you can open — PNG, SVG or JSON — at any
          time. That file is yours and does not need this service to keep
          working.
        </li>
      </ul>

      <h2>Your choices</h2>
      <ul>
        <li>
          Keep anything you would not want copied on a private board, and invite
          only the people you mean to.
        </li>
        <li>Sign out whenever you like; the session cookie goes with it.</li>
        <li>
          Ask for a copy of what is stored about you, or for it to be deleted.
        </li>
      </ul>

      <h2>Changes</h2>
      <p>
        This page is dated at the top. If something material changes — a new
        place data goes, a longer retention — it is described here rather than
        slipped in, and the date moves with it.
      </p>
    </LegalPage>
  );
}
