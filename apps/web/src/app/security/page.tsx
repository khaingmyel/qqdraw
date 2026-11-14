import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_EMAIL, pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Security — qqdraw",
  description:
    "What qqdraw protects, what it deliberately does not, who can reach your boards, and how to report a problem.",
  path: "/security",
});

const CONTACT = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function SecurityPage() {
  return (
    <LegalPage
      eyebrow="Security"
      title="How your data is protected"
      updated="14 November 2026"
      lead="The short version, with the parts that are not true left in: qqdraw is not end-to-end encrypted, a private board is an access rule rather than a secret, and the person running this instance can reach the database. Here is what is done about each of those."
    >
      <h2>What is protected</h2>
      <ul>
        <li>
          <strong>Signing in</strong> asks Google for your name, email address
          and avatar URL, and nothing else. The service never sees your Google
          password. An account is keyed on Google&rsquo;s subject id rather than
          the email address, because addresses are reassigned and renamed.
        </li>
        <li>
          <strong>The session</strong> lives in a cookie that script cannot read
          (HttpOnly), is not sent from other sites (SameSite=Lax), is marked
          Secure over HTTPS, and expires after 30 days. Signing out everywhere
          deletes the session rows — the cookie is worthless afterwards.
        </li>
        <li>
          <strong>New boards are private.</strong> A board opens for its owner
          and the accounts the owner invites. Guests knocking on a public board
          wait for the owner to let them in.
        </li>
        <li>
          <strong>Transport</strong> is HTTPS in production, with HSTS. The
          database is not published to the network; the API reaches it over a
          private link.
        </li>
        <li>
          <strong>Ceilings</strong> bound what one connection can do: message and
          byte rates on the realtime socket, a maximum element count and scene
          size per board, a maximum size per upload, and hourly limits on boards,
          invitations and mail.
        </li>
        <li>
          <strong>Asking the agent</strong> sends the text you typed and the
          text already on the board to the configured model provider. Images are
          not sent. Nothing is sent until you ask.
        </li>
      </ul>

      <h2>What is not protected</h2>
      <p>
        These are deliberate limits, not oversights. Knowing them is more useful
        than a badge.
      </p>
      <ul>
        <li>
          <strong>It is not end-to-end encrypted.</strong> The server holds the
          board in a form it can read. It has to: it renders the scene to send to
          the people in the room, and it hands the board&rsquo;s text to the
          agent when asked. Whoever operates the database can read what is in it.
        </li>
        <li>
          <strong>A private board is an access rule.</strong> It controls who may
          open the board. It does not stop an invited person from copying what is
          on it, and it does not encrypt the drawing.
        </li>
        <li>
          <strong>A public board is public.</strong> Anyone with the link can
          open, edit and copy it. Making it private later stops new visitors; it
          does not recall copies that already left.
        </li>
        <li>
          <strong>Identical images share one stored file.</strong> This is
          content-addressed deduplication: the same picture uploaded twice costs
          one copy. Access is still checked per board — the shared file is not
          reachable by knowing its hash.
        </li>
        <li>
          <strong>Backups follow their own schedule.</strong> Deleting a board or
          an account removes it from the live service at once; a copy in the
          operator&rsquo;s backups goes when that backup expires.
        </li>
      </ul>

      <h2>Who can see a board</h2>
      <ul>
        <li>
          <strong>Everyone in the room</strong> — the drawing, the name and
          colour they see for you, your cursor, and anything you post in chat or
          comments. On a public board that includes people you have never met.
        </li>
        <li>
          <strong>Platform administrators</strong> — the dashboard lists
          accounts and boards by title, owner, element count and dates. It has no
          way to open a board. As with any server, the operator controls the
          database itself, and this page does not pretend otherwise.
        </li>
        <li>
          <strong>The model provider</strong>, only when you use the agent, as
          described under <Link href="/privacy#the-agent">the agent</Link> in the
          privacy policy.
        </li>
      </ul>

      <h2>Reporting a problem</h2>
      <p>
        If you think you have found a way to read or change a board you should not
        be able to reach, write to {CONTACT} with the steps and what you saw. You
        will get a reply from a person.
      </p>
      <p>
        Please do not test on boards that are not yours, and do not run anything
        destructive against the service. There is no paid bounty, and this page
        will not claim one exists.
      </p>
      <p>
        A machine-readable copy of the contact is served at{" "}
        <a href="/.well-known/security.txt">/.well-known/security.txt</a>.
      </p>

      <h2>Where it runs</h2>
      <p>
        This instance runs on infrastructure chosen by its operator, and the
        operator is the right person to ask about the region, the host&rsquo;s
        disk encryption, and the backup schedule. The address on the{" "}
        <Link href="/privacy">privacy policy</Link> reaches them.
      </p>
    </LegalPage>
  );
}
