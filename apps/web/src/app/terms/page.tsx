import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal-page";
import { CONTACT_EMAIL, pageMetadata } from "@/lib/site";

export const metadata: Metadata = pageMetadata({
  title: "Terms of use — qqdraw",
  description:
    "The rules for using qqdraw: your account, your content, public boards, the agent, and what happens when something goes wrong.",
  path: "/terms",
});

const CONTACT = <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of use"
      updated="16 November 2026"
      lead="qqdraw is a shared whiteboard that is still being built. These are the rules for using it, in the order you are likely to need them."
    >
      <h2>What this service is</h2>
      <p>
        A board that several people can draw on at once. A public board opens
        from a link without an account; a gallery, private boards and
        invitations need one. It is free while it is being built, and it comes
        with no promise about uptime, speed or durability.
      </p>

      <h2>Your account</h2>
      <p>
        Sign in with Google. You are responsible for what happens under your
        account, so keep access to your Google account to yourself. You need to
        be old enough to agree to this where you live; if you are not, use the
        service with someone who is.
      </p>

      <h2>Your content</h2>
      <p>
        What you draw stays yours. To run the service, the operator needs
        permission to store it, send it to the people in the room, and render it
        back to you — and, when you ask the agent, to send your request and the
        board&rsquo;s text to the model provider described in the{" "}
        <Link href="/privacy">privacy policy</Link>. That is the whole of the
        permission, and it ends when the content is deleted. You are
        responsible for having the right to upload what you upload.
      </p>

      <h2>Keep it legal, keep it civil</h2>
      <ul>
        <li>
          Do not upload anything illegal, or anything you have no right to
          share.
        </li>
        <li>
          Do not use a board to harass, threaten, expose or impersonate anyone.
        </li>
        <li>
          Do not probe or attack the service, other people&rsquo;s accounts, or
          boards you were not invited to.
        </li>
        <li>
          Do not work around the limits — elements per board, turns per hour,
          invitations per board. They exist so the service stays usable for
          everyone.
        </li>
      </ul>
      <p>
        Board owners moderate their own boards: an owner can remove a member or
        block an account. The operator can disable the agent, or an account, for
        abuse.
      </p>

      <h2>Public means public</h2>
      <p>
        Anyone who has the link to a public board can read it, draw on it and
        take a copy, with or without an account. A private board is readable
        only by its owner and the people invited to it. Do not put secrets,
        passwords or other people&rsquo;s personal details on a public board.
      </p>

      <h2>The agent</h2>
      <p>
        The agent draws from a model. It is confident and sometimes wrong, so
        check what it produced before you rely on it. Turns are limited because
        each one costs money, and the operator may change or switch it off.
      </p>

      <h2>Analytics</h2>
      <p>
        When the operator configures a Google Analytics measurement id, this
        site measures how its pages are used on every visit, without asking
        first. Using the service means accepting that measurement as part of
        these terms.
      </p>
      <p>
        Google Analytics 4 receives the address of the page it is running on, the
        browser and device, an approximate location worked out from your IP
        address, and page views. It is not loaded on a board, on an invitation
        or in the admin console, so those addresses are never sent. It does not
        receive your account id, your email address, your name, the contents of
        a board, any board id or any invitation token. It is not used for
        advertising, and Google Signals is off.
      </p>
      <p>
        It sets the <code>_ga</code> cookies, which last up to two years. You
        can block or delete them in your browser; the product still works, and
        the <Link href="/privacy">privacy policy</Link> describes the same
        things in more detail.
      </p>

      <h2>Availability and data loss</h2>
      <p>
        This is software under construction. Boards can be lost — to a bug, a
        migration, or a server that stops. Export anything you would not want to
        lose; that file does not depend on this service. The service may change,
        and may stop; where it can, a change that matters will be announced on
        this site.
      </p>

      <h2>Ending use</h2>
      <p>
        You can stop at any time, and you can ask for your account and its
        boards to be deleted. An account can be closed for abuse. Deleting an
        account deletes the boards it owns, so export first.
      </p>

      <h2>Liability</h2>
      <p>
        qqdraw is provided as it is, without warranties. To the extent the law
        allows, the operator is not liable for lost boards, lost data, or
        indirect losses. Keep your own copy of anything that matters.
      </p>

      <h2>Changes to these terms</h2>
      <p>
        These terms are dated at the top. Continuing to use the service after a
        change means the version on this page applies. Questions go to{" "}
        {CONTACT}.
      </p>
    </LegalPage>
  );
}
