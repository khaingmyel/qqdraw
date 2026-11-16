import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_EMAIL, pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Privacy policy — qqdraw",
  description:
    "What qqdraw stores, why, who else sees it, and how to get it deleted. Page-level analytics, no advertising, no tracking pixels.",
  path: "/privacy",
});

const CONTACT = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="16 November 2026"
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
          No advertising, no tracking pixels, nothing sold or shared for
          advertising. The third-party scripts are Google Analytics, when this
          deployment configures it, and Google&rsquo;s sign-in script on the
          sign-in surface.
        </li>
        <li>
          Cursors, selections and the viewport are live only: they are passed
          between the browsers in the room and never written down. Close the tab
          and they are gone.
        </li>
      </ul>

      <h2>Cookies</h2>
      <p>
        Three for signing in and staying signed in, and two set by Google
        Analytics when the deployment measures usage.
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
        <li>
          <code>_ga</code> and <code>_ga_&lt;id&gt;</code> — set by Google
          Analytics on the first page load when the deployment measures usage.
          They tell one browser from another and expire after two years. They
          are not used to sign you in, and the site works without them.
        </li>
      </ul>

      <h2>Analytics</h2>
      <p>
        When this deployment has a Google Analytics measurement id configured,
        the site measures which pages are used on every visit. There is no
        prompt and no in-product switch: the operator&rsquo;s decision, set out
        here and in the <Link href="/terms">terms</Link>, is that usage is
        measured so the work goes where people actually are. A deployment
        without an id loads nothing from Google.
      </p>
      <p>Google Analytics 4 receives:</p>
      <ul>
        <li>
          <strong>The page you are on</strong>, as the address of that page. Only
          the pages outside a board are measured at all: the landing page, the
          boards list, the local drawing surface, the account page and these
          policy pages.
        </li>
        <li>
          <strong>The browser and device</strong>, read from the user-agent
          string the browser already sends, and an approximate location worked
          out from your IP address. Google does not keep the address itself in
          Analytics.
        </li>
        <li>
          <strong>Page views</strong> and the interactions Google measures by
          default — not a recording of the canvas.
        </li>
      </ul>
      <p>
        Not sent: your account id, your email address, your display name, the
        contents of any board, or any board id or invitation token. A board and
        an invitation are not measured at all — no tag, no cookie, no request —
        because their address is the thing that makes them reachable, and
        Google&rsquo;s tag reports the address it is running on. The admin
        console is left out the same way. qqdraw never sets a user id on the
        tag, never enables Google Signals and never turns on advertising
        features.
      </p>
      <p>
        The <code>_ga</code> cookies are set on the first page load. You can
        block or clear them in your browser; the product works the same without
        them, and blocking them does not change what you can do here.
      </p>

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

      <h2 id="the-agent">The agent</h2>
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
        <li>
          <strong>Google</strong>, as described above — page routes, the browser
          and an approximate location, never a board or an account.
        </li>
      </ul>
      <p>
        Nobody else. Nothing is sold, rented or shared for advertising, and this
        service keeps no profile of what you do — the only measurement it can
        make is the page-view one described above, and only while you allow it.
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
          and its blocks. You can do it yourself on the{" "}
          <Link href="/account">account page</Link>; it is immediate, and there
          is no grace period.
        </li>
        <li>
          Copies in the operator&rsquo;s backups are removed on that
          backup&rsquo;s own schedule. Ask {CONTACT} for the retention period of
          this deployment.
        </li>
        <li>
          You can export one board as PNG, SVG or JSON from the board itself, or
          download every board you own from the{" "}
          <Link href="/account">account page</Link>. Those files are yours and
          do not need this service to keep working.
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
          Block or clear the <code>_ga</code> cookies in your browser if you do
          not want to be measured. Analytics is not used for advertising, and
          blocking it does not change what you can do here.
        </li>
        <li>
          Take a copy of everything, end every session, or delete the account on
          the <Link href="/account">account page</Link>. Writing to {CONTACT}
          still works if something there does not.
        </li>
      </ul>

      <h2>How this is protected</h2>
      <p>
        The plain-language version — what is encrypted, what is not, who can
        reach the database, and how to report a problem — is on the{" "}
        <Link href="/security">security page</Link>.
      </p>

      <h2>Changes</h2>
      <p>
        This page is dated at the top. If something material changes — a new
        place data goes, a longer retention — it is described here rather than
        slipped in, and the date moves with it.
      </p>
    </LegalPage>
  );
}
